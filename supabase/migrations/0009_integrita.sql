-- 0009 · Integrità: un account = un laboratorio, scarichi solo su lotti esistenti, lotti scaduti esclusi,
--        scarico di produzione non falsificabile, richieste ripetute senza errori, inviti più lunghi.

-- 1) Un account appartiene a un solo laboratorio (vincolo nel database, non solo un controllo)
do $$
begin
  if exists (select 1 from public.members group by user_id having count(*) > 1) then
    raise exception 'Ci sono account in più laboratori: sistemare prima di applicare questa migrazione';
  end if;
end $$;
create unique index if not exists members_one_lab_per_user on public.members (user_id);

create or replace function public.create_tenant(p_name text, p_display_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  t uuid;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  perform pg_advisory_xact_lock(hashtextextended('member:' || auth.uid()::text, 0));
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'Questo account appartiene già a un panificio';
  end if;
  insert into public.tenants (name) values (trim(p_name)) returning id into t;
  begin
    insert into public.members (tenant_id, user_id, role, display_name) values (t, auth.uid(), 'admin', trim(p_display_name));
  exception when unique_violation then
    raise exception 'Questo account appartiene già a un panificio';
  end;
  return t;
end $$;

create or replace function public.accept_invite(p_code text, p_display_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_invite public.invites%rowtype;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  if char_length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Inserisci il tuo nome'; end if;
  perform pg_advisory_xact_lock(hashtextextended('member:' || auth.uid()::text, 0));
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'Questo account appartiene già a un panificio';
  end if;

  select * into v_invite from public.invites i
    where i.code = v_code and i.used_by is null and i.expires_at > now()
    for update;
  if not found then raise exception 'Codice non valido o scaduto'; end if;

  begin
    insert into public.members (tenant_id, user_id, role, display_name)
      values (v_invite.tenant_id, auth.uid(), v_invite.role, trim(p_display_name));
  exception when unique_violation then
    raise exception 'Questo account appartiene già a un panificio';
  end;
  update public.invites set used_by = auth.uid(), used_at = now() where code = v_invite.code;
  return v_invite.tenant_id;
end $$;

-- Inviti più lunghi (64 bit invece di 40)
create or replace function public.create_invite(p_role text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_tenant uuid;
  v_code text;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  if p_role not in ('admin', 'capoturno', 'operatore') then raise exception 'Ruolo non valido'; end if;
  select m.tenant_id into v_tenant from public.members m where m.user_id = auth.uid() and m.role = 'admin' limit 1;
  if v_tenant is null then raise exception 'Solo l''amministratore può creare inviti'; end if;
  v_code := upper(encode(extensions.gen_random_bytes(8), 'hex'));
  insert into public.invites (code, tenant_id, role, created_by) values (v_code, v_tenant, p_role, auth.uid());
  return v_code;
end $$;

-- 2) Righe di lab_items: tipo e identificativo non si cambiano; lo scarico di produzione (flourUsage) e la giacenza
--    li scrivono solo le funzioni, anche quando il campo non c'era ancora
create or replace function public.lab_items_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  via_function boolean := coalesce(current_setting('panificio.stock_rpc', true), '') = 'on';
begin
  if tg_op = 'UPDATE' and (new.kind <> old.kind or new.id <> old.id or new.tenant_id <> old.tenant_id) then
    raise exception 'Tipo e identificativo di un elemento non si possono cambiare';
  end if;
  if not via_function then
    if new.kind = 'batch' then
      if tg_op = 'UPDATE' and old.data ? 'flourUsage' then
        new.data := jsonb_set(new.data, '{flourUsage}', old.data -> 'flourUsage');
      else
        new.data := new.data - 'flourUsage';
      end if;
    elsif new.kind = 'stock' and tg_op = 'UPDATE' then
      new.data := jsonb_set(new.data, '{qty}', coalesce(old.data -> 'qty', '0'::jsonb));
    end if;
  end if;
  return new;
end $$;

-- 3) Movimento manuale: richieste identiche e simultanee danno lo stesso risultato; quantità controllate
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
  if p_delta is null or p_delta = 0 or p_delta = 'NaN'::numeric or abs(p_delta) > 1000000 then raise exception 'Quantità non valida'; end if;
  if (p_kind = 'carico' and p_delta < 0) or (p_kind = 'scarico' and p_delta > 0) then raise exception 'Il segno della quantità non corrisponde al tipo di movimento'; end if;
  if p_kind in ('scarico', 'rettifica') and char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Scrivi la causale del movimento'; end if;
  if p_client_ref is null or char_length(p_client_ref) = 0 or char_length(p_client_ref) > 200 then raise exception 'Riferimento del movimento non valido'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || p_client_ref, 0));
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
  if p_counted is null or p_counted < 0 or p_counted = 'NaN'::numeric or p_counted > 1000000 then raise exception 'Quantità contata non valida'; end if;
  if p_client_ref is null or char_length(p_client_ref) = 0 or char_length(p_client_ref) > 200 then raise exception 'Riferimento del movimento non valido'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || p_client_ref, 0));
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

-- 4) Scarico di produzione: il lotto deve esistere ed essere del laboratorio; i lotti scaduti non si usano
create or replace function public.consume_for_batch(p_batch_id text, p_lines jsonb, p_operator text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid; line jsonb; r record; v_need numeric; v_take numeric; v_new numeric; v_expired numeric;
  v_alloc jsonb := '[]'::jsonb; v_missing jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  select m.tenant_id into v_tenant from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;
  if char_length(trim(coalesce(p_operator, ''))) < 2 then raise exception 'Operatore mancante'; end if;
  if p_batch_id is null or char_length(p_batch_id) = 0 or char_length(p_batch_id) > 80 then raise exception 'Lotto mancante'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) > 60 then raise exception 'Elenco ingredienti non valido'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || p_batch_id, 0));

  perform 1 from public.lab_items where tenant_id = v_tenant and kind = 'batch' and id = p_batch_id and not deleted for update;
  if not found then raise exception 'Lotto di produzione non trovato: attendi la sincronizzazione e riprova'; end if;

  if exists (select 1 from public.stock_movements where tenant_id = v_tenant and batch_id = p_batch_id and kind = 'produzione') then
    return jsonb_build_object('already', true, 'allocations',
      (select coalesce(jsonb_agg(jsonb_build_object('ingredient', m.ingredient, 'stockId', m.stock_id, 'name', m.product, 'lot', m.lot, 'expiry', m.expiry, 'kg', -m.delta) order by m.created_at), '[]'::jsonb)
         from public.stock_movements m where m.tenant_id = v_tenant and m.batch_id = p_batch_id and m.kind = 'produzione'),
      'missing', '[]'::jsonb);
  end if;

  perform set_config('panificio.stock_rpc', 'on', true);
  for line in select * from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(line) is distinct from 'object' then raise exception 'Elenco ingredienti non valido'; end if;
    v_need := coalesce(nullif(line ->> 'kg', '')::numeric, 0);
    if v_need <= 0 or v_need = 'NaN'::numeric or v_need > 100000 or coalesce(line ->> 'product', '') = '' then continue; end if;
    for r in
      select i.id, i.data from public.lab_items i
       where i.tenant_id = v_tenant and i.kind = 'stock' and not i.deleted
         and lower(trim(i.data ->> 'name')) = lower(trim(line ->> 'product'))
         and lower(coalesce(i.data ->> 'unit', '')) = 'kg'
         and coalesce(nullif(i.data ->> 'qty', '')::numeric, 0) > 0
         and public.parse_expiry(i.data ->> 'expiry') >= current_date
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
      select coalesce(sum((i.data ->> 'qty')::numeric), 0) into v_expired from public.lab_items i
       where i.tenant_id = v_tenant and i.kind = 'stock' and not i.deleted and lower(trim(i.data ->> 'name')) = lower(trim(line ->> 'product'))
         and lower(coalesce(i.data ->> 'unit', '')) = 'kg' and public.parse_expiry(i.data ->> 'expiry') < current_date;
      v_missing := v_missing || jsonb_build_object('ingredient', line ->> 'ingredient', 'product', line ->> 'product', 'kg', v_need, 'expired_kg', v_expired);
      v_alloc := v_alloc || jsonb_build_object('ingredient', line ->> 'ingredient', 'stockId', '', 'name', line ->> 'ingredient', 'lot', 'non collegato', 'kg', v_need, 'unmatched', true);
    end if;
  end loop;

  update public.lab_items set data = jsonb_set(data, '{flourUsage}', v_alloc) where tenant_id = v_tenant and kind = 'batch' and id = p_batch_id;
  perform set_config('panificio.stock_rpc', '', true);
  return jsonb_build_object('already', false, 'allocations', v_alloc, 'missing', v_missing);
end $$;
