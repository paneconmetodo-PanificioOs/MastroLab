-- 0007 · Magazzino a movimenti: registro immutabile, scarico produzione senza doppioni, FEFO su più lotti
-- Sostituisce le tabelle/funzioni inutilizzate lab_records, stock_movements (vecchia), stock_balances, add_haccp_correction.

-- 1) Pulizia (si ferma da sola se le tabelle vecchie contengono righe)
do $$
declare
  has_rows boolean;
begin
  -- SQL dinamico: su un progetto nuovo le tabelle vecchie non esistono e un riferimento diretto farebbe fallire lo script.
  if to_regclass('public.lab_records') is not null then
    execute 'select exists (select 1 from public.lab_records)' into has_rows;
    if has_rows then raise exception 'lab_records non è vuota: pulizia annullata'; end if;
  end if;
  if to_regclass('public.stock_movements') is not null then
    execute 'select exists (select 1 from public.stock_movements)' into has_rows;
    if has_rows then raise exception 'stock_movements non è vuota: pulizia annullata'; end if;
  end if;
end $$;
drop function if exists public.add_haccp_correction(text, text, jsonb, timestamptz, text, text);
drop function if exists public.stock_balances();
drop table if exists public.lab_records cascade;
drop table if exists public.stock_movements cascade;
drop function if exists public.stock_movements_guard();
drop function if exists public.lab_records_touch();

-- 2) Registro dei movimenti
create table public.stock_movements (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  stock_id         text not null,
  kind             text not null check (kind in ('carico', 'scarico', 'produzione', 'inventario', 'rettifica')),
  delta            numeric not null check (delta <> 0),
  qty_after        numeric not null,
  reason           text check (reason is null or char_length(reason) <= 300),
  product          text,
  lot              text,
  expiry           text,
  batch_id         text,
  ingredient       text,
  operator         text not null check (char_length(operator) between 2 and 80),
  account_user_id  uuid not null,
  client_ref       text not null check (char_length(client_ref) between 1 and 200),
  created_at       timestamptz not null default clock_timestamp()
);
create unique index stock_movements_ref_idx on public.stock_movements (tenant_id, client_ref);
create unique index stock_movements_batch_idx on public.stock_movements (tenant_id, batch_id, stock_id, coalesce(ingredient, '')) where kind = 'produzione';
create index stock_movements_item_idx on public.stock_movements (tenant_id, stock_id, created_at desc);

create or replace function public.stock_movements_immutable()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'I movimenti di magazzino non sono modificabili né cancellabili: registra una rettifica.';
end $$;
create trigger stock_movements_no_change before update or delete on public.stock_movements
  for each row execute function public.stock_movements_immutable();
create trigger stock_movements_no_truncate before truncate on public.stock_movements
  for each statement execute function public.stock_movements_immutable();

alter table public.stock_movements enable row level security;
revoke all on public.stock_movements from anon, authenticated;
grant select on public.stock_movements to authenticated;
create policy stock_movements_select on public.stock_movements
  for select to authenticated using (public.is_member(tenant_id));

-- 3) Scadenza gg/mm/aaaa → data (illeggibile = in fondo alla fila FEFO)
create or replace function public.parse_expiry(p text)
returns date language plpgsql stable set search_path = public as $$
begin
  if p is null or p !~ '^\s*\d{1,2}/\d{1,2}/\d{4}\s*$' then return date '9999-12-31'; end if;
  return to_date(trim(p), 'DD/MM/YYYY');
exception when others then
  return date '9999-12-31';
end $$;

-- 4) La giacenza (qty) e lo scarico produzione (flourUsage) li cambiano solo le funzioni: il resto dell'app non li sovrascrive
create or replace function public.lab_items_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('panificio.stock_rpc', true), '') <> 'on' then
    if new.kind = 'stock' then
      new.data := jsonb_set(new.data, '{qty}', coalesce(old.data -> 'qty', '0'::jsonb));
    elsif new.kind = 'batch' and old.data ? 'flourUsage' then
      new.data := jsonb_set(new.data, '{flourUsage}', old.data -> 'flourUsage');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lab_items_guard on public.lab_items;
create trigger lab_items_guard before insert or update on public.lab_items
  for each row execute function public.lab_items_guard();

-- Un articolo nuovo con giacenza iniziale genera il suo carico nel registro
create or replace function public.lab_items_stock_initial()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  q numeric := coalesce(nullif(new.data ->> 'qty', '')::numeric, 0);
begin
  if new.kind = 'stock' and q > 0 then
    insert into public.stock_movements (tenant_id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, operator, account_user_id, client_ref)
    values (new.tenant_id, new.id, 'carico', q, q, 'Carico iniziale', new.data ->> 'name', new.data ->> 'lot', new.data ->> 'expiry',
            coalesce(nullif(trim(new.data ->> 'operator'), ''), 'App'), coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid), 'init-' || new.id)
    on conflict do nothing;
  end if;
  return null;
end $$;
drop trigger if exists lab_items_stock_initial on public.lab_items;
create trigger lab_items_stock_initial after insert on public.lab_items
  for each row execute function public.lab_items_stock_initial();

-- Carichi iniziali per gli articoli già presenti
insert into public.stock_movements (tenant_id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, operator, account_user_id, client_ref)
select i.tenant_id, i.id, 'carico', (i.data ->> 'qty')::numeric, (i.data ->> 'qty')::numeric, 'Carico iniziale (migrazione)', i.data ->> 'name', i.data ->> 'lot', i.data ->> 'expiry',
       coalesce(nullif(trim(i.data ->> 'operator'), ''), 'Migrazione'), '00000000-0000-0000-0000-000000000000'::uuid, 'init-' || i.id
from public.lab_items i
where i.kind = 'stock' and not i.deleted and coalesce(nullif(i.data ->> 'qty', '')::numeric, 0) > 0
on conflict do nothing;

-- 5) Movimento manuale: carico, scarico, rettifica (idempotente per client_ref)
create or replace function public.record_stock_movement(p_stock_id text, p_kind text, p_delta numeric, p_reason text, p_operator text, p_client_ref text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid; v_role text; v_row public.lab_items%rowtype; v_new numeric; v_dup public.stock_movements%rowtype;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  select m.tenant_id, m.role into v_tenant, v_role from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;
  if p_kind not in ('carico', 'scarico', 'rettifica') then raise exception 'Tipo di movimento non valido'; end if;
  if p_kind = 'rettifica' and v_role not in ('admin', 'capoturno') then raise exception 'Solo amministratore e capoturno possono rettificare la giacenza'; end if;
  if char_length(trim(coalesce(p_operator, ''))) < 2 then raise exception 'Operatore mancante'; end if;
  if p_delta is null or p_delta = 0 then raise exception 'Quantità non valida'; end if;
  if (p_kind = 'carico' and p_delta < 0) or (p_kind = 'scarico' and p_delta > 0) then raise exception 'Il segno della quantità non corrisponde al tipo di movimento'; end if;
  if p_kind in ('scarico', 'rettifica') and char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Scrivi la causale del movimento'; end if;

  select * into v_dup from public.stock_movements where tenant_id = v_tenant and client_ref = p_client_ref;
  if found then return jsonb_build_object('qty', v_dup.qty_after, 'duplicate', true); end if;

  select * into v_row from public.lab_items where tenant_id = v_tenant and kind = 'stock' and id = p_stock_id and not deleted for update;
  if not found then raise exception 'Articolo di magazzino non trovato'; end if;
  v_new := round(coalesce(nullif(v_row.data ->> 'qty', '')::numeric, 0) + p_delta, 3);
  if v_new < 0 then
    raise exception 'Giacenza insufficiente: disponibili % %', coalesce(v_row.data ->> 'qty', '0'), coalesce(v_row.data ->> 'unit', '');
  end if;

  perform set_config('panificio.stock_rpc', 'on', true);
  update public.lab_items set data = jsonb_set(data, '{qty}', to_jsonb(v_new)) where tenant_id = v_tenant and kind = 'stock' and id = p_stock_id;
  perform set_config('panificio.stock_rpc', '', true);

  insert into public.stock_movements (tenant_id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, operator, account_user_id, client_ref)
  values (v_tenant, p_stock_id, p_kind, p_delta, v_new, nullif(trim(p_reason), ''), v_row.data ->> 'name', v_row.data ->> 'lot', v_row.data ->> 'expiry', trim(p_operator), auth.uid(), p_client_ref);
  return jsonb_build_object('qty', v_new, 'duplicate', false);
end $$;

-- 6) Inventario: si conta la quantità reale, il movimento è la differenza (solo amministratore e capoturno)
create or replace function public.record_inventory(p_stock_id text, p_counted numeric, p_reason text, p_operator text, p_client_ref text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid; v_role text; v_row public.lab_items%rowtype; v_old numeric; v_delta numeric; v_dup public.stock_movements%rowtype;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  select m.tenant_id, m.role into v_tenant, v_role from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;
  if v_role not in ('admin', 'capoturno') then raise exception 'Solo amministratore e capoturno possono fare l''inventario'; end if;
  if char_length(trim(coalesce(p_operator, ''))) < 2 then raise exception 'Operatore mancante'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'Quantità contata non valida'; end if;

  select * into v_dup from public.stock_movements where tenant_id = v_tenant and client_ref = p_client_ref;
  if found then return jsonb_build_object('qty', v_dup.qty_after, 'duplicate', true); end if;

  select * into v_row from public.lab_items where tenant_id = v_tenant and kind = 'stock' and id = p_stock_id and not deleted for update;
  if not found then raise exception 'Articolo di magazzino non trovato'; end if;
  v_old := coalesce(nullif(v_row.data ->> 'qty', '')::numeric, 0);
  v_delta := round(p_counted - v_old, 3);
  if v_delta = 0 then return jsonb_build_object('qty', v_old, 'duplicate', false, 'unchanged', true); end if;

  perform set_config('panificio.stock_rpc', 'on', true);
  update public.lab_items set data = jsonb_set(data, '{qty}', to_jsonb(round(p_counted, 3))) where tenant_id = v_tenant and kind = 'stock' and id = p_stock_id;
  perform set_config('panificio.stock_rpc', '', true);

  insert into public.stock_movements (tenant_id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, operator, account_user_id, client_ref)
  values (v_tenant, p_stock_id, 'inventario', v_delta, round(p_counted, 3), coalesce(nullif(trim(p_reason), ''), 'Inventario'), v_row.data ->> 'name', v_row.data ->> 'lot', v_row.data ->> 'expiry', trim(p_operator), auth.uid(), p_client_ref);
  return jsonb_build_object('qty', round(p_counted, 3), 'duplicate', false);
end $$;

-- 7) Consumo per un lotto di produzione: FEFO su più lotti, una sola volta per lotto, tutto in una transazione
create or replace function public.consume_for_batch(p_batch_id text, p_lines jsonb, p_operator text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid; line jsonb; r record; v_need numeric; v_take numeric; v_new numeric;
  v_alloc jsonb := '[]'::jsonb; v_missing jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  select m.tenant_id into v_tenant from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;
  if char_length(trim(coalesce(p_operator, ''))) < 2 then raise exception 'Operatore mancante'; end if;
  if p_batch_id is null or char_length(p_batch_id) = 0 then raise exception 'Lotto mancante'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Elenco ingredienti non valido'; end if;

  -- Due operatori sullo stesso lotto: il secondo aspetta il primo e poi trova lo scarico già fatto
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || p_batch_id, 0));

  if exists (select 1 from public.stock_movements where tenant_id = v_tenant and batch_id = p_batch_id and kind = 'produzione') then
    return jsonb_build_object('already', true, 'allocations',
      (select coalesce(jsonb_agg(jsonb_build_object('ingredient', m.ingredient, 'stockId', m.stock_id, 'name', m.product, 'lot', m.lot, 'expiry', m.expiry, 'kg', -m.delta) order by m.created_at), '[]'::jsonb)
         from public.stock_movements m where m.tenant_id = v_tenant and m.batch_id = p_batch_id and m.kind = 'produzione'),
      'missing', '[]'::jsonb);
  end if;

  perform set_config('panificio.stock_rpc', 'on', true);
  for line in select * from jsonb_array_elements(p_lines) loop
    v_need := coalesce(nullif(line ->> 'kg', '')::numeric, 0);
    if v_need <= 0 or coalesce(line ->> 'product', '') = '' then continue; end if;
    for r in
      select i.id, i.data from public.lab_items i
       where i.tenant_id = v_tenant and i.kind = 'stock' and not i.deleted
         and lower(trim(i.data ->> 'name')) = lower(trim(line ->> 'product'))
         and lower(coalesce(i.data ->> 'unit', '')) = 'kg'
         and coalesce(nullif(i.data ->> 'qty', '')::numeric, 0) > 0
       order by public.parse_expiry(i.data ->> 'expiry'), i.id
       for update
    loop
      exit when v_need <= 0;
      v_take := least(v_need, (r.data ->> 'qty')::numeric);
      v_new := round((r.data ->> 'qty')::numeric - v_take, 3);
      update public.lab_items set data = jsonb_set(data, '{qty}', to_jsonb(v_new)) where tenant_id = v_tenant and kind = 'stock' and id = r.id;
      insert into public.stock_movements (tenant_id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, batch_id, ingredient, operator, account_user_id, client_ref)
      values (v_tenant, r.id, 'produzione', -v_take, v_new, 'Produzione', r.data ->> 'name', r.data ->> 'lot', r.data ->> 'expiry', p_batch_id, line ->> 'ingredient', trim(p_operator), auth.uid(),
              'prod-' || p_batch_id || '-' || r.id || '-' || md5(coalesce(line ->> 'ingredient', '')));
      v_alloc := v_alloc || jsonb_build_object('ingredient', line ->> 'ingredient', 'stockId', r.id, 'name', r.data ->> 'name', 'lot', r.data ->> 'lot', 'expiry', r.data ->> 'expiry', 'kg', v_take);
      v_need := round(v_need - v_take, 3);
    end loop;
    if v_need > 0 then
      v_missing := v_missing || jsonb_build_object('ingredient', line ->> 'ingredient', 'product', line ->> 'product', 'kg', v_need);
      v_alloc := v_alloc || jsonb_build_object('ingredient', line ->> 'ingredient', 'stockId', '', 'name', line ->> 'ingredient', 'lot', 'non collegato', 'kg', v_need, 'unmatched', true);
    end if;
  end loop;

  -- Lo scarico effettivo resta scritto nel lotto di produzione (tracciabilità)
  update public.lab_items set data = jsonb_set(data, '{flourUsage}', v_alloc) where tenant_id = v_tenant and kind = 'batch' and id = p_batch_id;
  perform set_config('panificio.stock_rpc', '', true);
  return jsonb_build_object('already', false, 'allocations', v_alloc, 'missing', v_missing);
end $$;

-- 8) Compatibilità con la versione precedente dell'app: la variazione passa dal registro
create or replace function public.adjust_stock(p_id text, p_delta numeric)
returns numeric
language plpgsql security definer set search_path = public as $$
declare v_res jsonb;
begin
  v_res := public.record_stock_movement(p_id, case when p_delta < 0 then 'scarico' else 'carico' end, p_delta, 'Variazione da versione precedente dell''app', 'App', gen_random_uuid()::text);
  return (v_res ->> 'qty')::numeric;
end $$;

revoke all on function public.record_stock_movement(text, text, numeric, text, text, text) from public, anon;
revoke all on function public.record_inventory(text, numeric, text, text, text) from public, anon;
revoke all on function public.consume_for_batch(text, jsonb, text) from public, anon;
revoke all on function public.adjust_stock(text, numeric) from public, anon;
revoke all on function public.lab_items_stock_initial() from public, anon, authenticated;
grant execute on function public.record_stock_movement(text, text, numeric, text, text, text) to authenticated;
grant execute on function public.record_inventory(text, numeric, text, text, text) to authenticated;
grant execute on function public.consume_for_batch(text, jsonb, text) to authenticated;
grant execute on function public.adjust_stock(text, numeric) to authenticated;
