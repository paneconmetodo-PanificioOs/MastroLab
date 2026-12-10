-- 0013 · Abbonamento e prova gratuita, ruoli sui registri, storico dei lotti, limite sul passato,
--        ritiro di adjust_stock. (Revisione del 02/12/2026: K-1, K-2, K-6, K-8 e "prova che scade".)
-- Nessun dato esistente viene modificato, salvo lo stato dei laboratori già presenti (resta "attivo").
-- I rifiuti arrivano all'app come errori P0001: la coda li mette tra i "dati non salvati" con il messaggio.

-- 1) Stato dell'abbonamento del laboratorio ----------------------------------------------------------
alter table public.tenants add column if not exists plan_status text not null default 'prova'
  check (plan_status in ('prova', 'attivo', 'sospeso'));
alter table public.tenants add column if not exists active_until timestamptz;

-- i laboratori già esistenti restano attivi senza scadenza
update public.tenants set plan_status = 'attivo'
  where plan_status = 'prova' and active_until is null;

-- l'amministratore del laboratorio cambia solo nome e impostazioni, non lo stato dell'abbonamento
revoke update on public.tenants from authenticated;
grant update (name, settings) on public.tenants to authenticated;

create or replace function public.tenant_writable(t uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select plan_status <> 'sospeso' and (active_until is null or active_until > now())
                   from public.tenants where id = t), false)
$$;
revoke all on function public.tenant_writable(uuid) from public, anon;
grant execute on function public.tenant_writable(uuid) to authenticated;

create or replace function public.assert_tenant_writable()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.tenant_writable(new.tenant_id) then
    raise exception 'Il periodo di prova o l''abbonamento di MastroLab è scaduto. I dati restano consultabili ed esportabili; per riattivarlo scrivi a Pane con Metodo (@paneconmetodo).'
      using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.assert_tenant_writable() from public, anon, authenticated;

drop trigger if exists lab_items_writable on public.lab_items;
create trigger lab_items_writable before insert or update on public.lab_items
  for each row execute function public.assert_tenant_writable();
drop trigger if exists haccp_records_writable on public.haccp_records;
create trigger haccp_records_writable before insert on public.haccp_records
  for each row execute function public.assert_tenant_writable();
drop trigger if exists stock_movements_writable on public.stock_movements;
create trigger stock_movements_writable before insert on public.stock_movements
  for each row execute function public.assert_tenant_writable();
drop trigger if exists invites_writable on public.invites;
create trigger invites_writable before insert on public.invites
  for each row execute function public.assert_tenant_writable();

-- Prova gratuita: chi crea un laboratorio ha 7 giorni. Il titolare del servizio la prolunga o la attiva.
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
  insert into public.tenants (name, plan_status, active_until)
    values (trim(p_name), 'prova', now() + interval '7 days') returning id into t;
  begin
    insert into public.members (tenant_id, user_id, role, display_name) values (t, auth.uid(), 'admin', trim(p_display_name));
  exception when unique_violation then
    raise exception 'Questo account appartiene già a un panificio';
  end;
  return t;
end $$;
revoke all on function public.create_tenant(text, text) from public, anon;
grant execute on function public.create_tenant(text, text) to authenticated;

-- Solo per il titolare del servizio (SQL Editor / service_role): attiva, prolunga o sospende un laboratorio.
-- Esempi:  select public.set_tenant_plan('<id>', 'attivo', '2027-12-31');
--          select public.set_tenant_plan('<id>', 'prova', now() + interval '7 days');
--          select public.set_tenant_plan('<id>', 'sospeso', null);
create or replace function public.set_tenant_plan(p_tenant uuid, p_status text, p_until timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('prova', 'attivo', 'sospeso') then raise exception 'Stato non valido'; end if;
  update public.tenants set plan_status = p_status, active_until = p_until where id = p_tenant;
  if not found then raise exception 'Laboratorio non trovato'; end if;
end $$;
revoke all on function public.set_tenant_plan(uuid, text, timestamptz) from public, anon, authenticated;

-- 2) Registri HACCP: ruoli, tipi ammessi, limite sul passato (K-1, K-6) -----------------------------
create or replace function public.add_haccp_record(
  p_kind text,
  p_client_ref text,
  p_payload jsonb,
  p_recorded_at timestamptz,
  p_declared_operator text,
  p_supersedes uuid default null,
  p_reason text default null
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_tenant uuid;
  v_name text;
  v_role text;
  v_existing uuid;
  v_seq bigint;
  v_prev text;
  v_id uuid := gen_random_uuid();
  v_hash text;
  v_received timestamptz := clock_timestamp();
  v_orig public.haccp_records%rowtype;
  v_manager boolean;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;

  select m.tenant_id, m.display_name, m.role into v_tenant, v_name, v_role
    from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;
  v_manager := v_role in ('admin', 'capoturno');

  if p_client_ref is null or char_length(p_client_ref) = 0 or char_length(p_client_ref) > 80 then
    raise exception 'Riferimento della registrazione non valido';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text, 0));

  -- la stessa richiesta ripetuta restituisce il registro già salvato (prima di ogni altro controllo)
  select r.id into v_existing from public.haccp_records r
    where r.tenant_id = v_tenant and r.client_ref = p_client_ref;
  if v_existing is not null then return v_existing; end if;

  if p_kind not in ('temperatura', 'non_conformita') then
    raise exception 'Tipo di registrazione non ancora disponibile';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8000 then
    raise exception 'Contenuto della registrazione non valido';
  end if;
  if p_recorded_at is null or p_recorded_at > now() + interval '1 day' then
    raise exception 'Data della registrazione non valida';
  end if;
  -- niente registrazioni nuove datate oltre 7 giorni prima (la rettifica conserva la data dell'originale)
  if p_supersedes is null and p_recorded_at < now() - interval '7 days' then
    raise exception 'Data della registrazione troppo vecchia: non si possono inserire registri con più di 7 giorni di ritardo';
  end if;

  if p_kind = 'temperatura' then
    if jsonb_typeof(p_payload->'area') is distinct from 'string'
       or jsonb_typeof(p_payload->'value') is distinct from 'number'
       or jsonb_typeof(p_payload->'min') is distinct from 'number'
       or jsonb_typeof(p_payload->'max') is distinct from 'number' then
      raise exception 'Registrazione di temperatura non valida';
    end if;
    if (p_payload->>'value')::numeric not between -100 and 300 then
      raise exception 'Temperatura non plausibile';
    end if;
  elsif p_kind = 'non_conformita' then
    if jsonb_typeof(p_payload->'logRef') is distinct from 'string'
       or jsonb_typeof(p_payload->'action') is distinct from 'string' then
      raise exception 'Registrazione di non conformità non valida';
    end if;
    if (p_payload->>'type' = 'richiamo' or p_payload->>'logRef' like 'richiamo:%') and not v_manager then
      raise exception 'Ritiri e richiami li gestiscono il responsabile o l''amministratore';
    end if;
  end if;

  if p_supersedes is not null then
    select * into v_orig from public.haccp_records r where r.id = p_supersedes and r.tenant_id = v_tenant;
    if not found then raise exception 'Record da rettificare non trovato'; end if;
    if v_orig.kind <> p_kind then raise exception 'La rettifica deve essere dello stesso tipo del registro originale'; end if;
    if not v_manager then
      if v_orig.kind <> 'temperatura' or v_orig.account_user_id is distinct from auth.uid()
         or v_orig.received_at < now() - interval '24 hours' then
        raise exception 'L''operatore può rettificare solo i propri controlli di temperatura entro 24 ore; per gli altri serve il responsabile';
      end if;
    end if;
    if char_length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Scrivi il motivo della rettifica'; end if;
  end if;

  select r.seq, r.hash into v_seq, v_prev from public.haccp_records r
    where r.tenant_id = v_tenant order by r.seq desc limit 1;
  v_seq := coalesce(v_seq, 0) + 1;
  v_prev := coalesce(v_prev, repeat('0', 64));

  v_hash := public.haccp_compute_hash_v2(v_prev, v_tenant, v_seq, p_kind, p_client_ref, p_payload,
    p_recorded_at, v_received, trim(p_declared_operator), auth.uid(), v_name, v_id, p_supersedes, p_reason);

  insert into public.haccp_records (id, tenant_id, seq, kind, client_ref, payload, recorded_at, received_at,
    declared_operator, account_user_id, account_name, supersedes_id, reason, prev_hash, hash, hash_version)
  values (v_id, v_tenant, v_seq, p_kind, p_client_ref, p_payload, p_recorded_at, v_received,
    trim(p_declared_operator), auth.uid(), v_name, p_supersedes, p_reason, v_prev, v_hash, 2);

  return v_id;
end $$;
revoke all on function public.add_haccp_record(text, text, jsonb, timestamptz, text, uuid, text) from public, anon;
grant execute on function public.add_haccp_record(text, text, jsonb, timestamptz, text, uuid, text) to authenticated;

-- 3) Storico delle modifiche ai dati del laboratorio (K-2) -------------------------------------------
create table if not exists public.lab_items_history (
  seq          bigint generated always as identity primary key,
  tenant_id    uuid not null references public.tenants(id) on delete restrict,
  kind         text not null,
  id           text not null,
  changed_at   timestamptz not null default clock_timestamp(),
  changed_by   uuid,
  old_data     jsonb,
  new_data     jsonb,
  old_deleted  boolean,
  new_deleted  boolean
);
create index if not exists lab_items_history_item_idx on public.lab_items_history (tenant_id, kind, id, changed_at);
alter table public.lab_items_history enable row level security;
revoke all on public.lab_items_history from anon, authenticated;
grant select on public.lab_items_history to authenticated;
drop policy if exists lab_items_history_select on public.lab_items_history;
create policy lab_items_history_select on public.lab_items_history
  for select to authenticated using (public.is_member(tenant_id));

create or replace function public.lab_items_history_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Lo storico delle modifiche non si modifica né si cancella';
end $$;
revoke execute on function public.lab_items_history_immutable() from public, anon, authenticated;
drop trigger if exists lab_items_history_no_change on public.lab_items_history;
create trigger lab_items_history_no_change before update or delete on public.lab_items_history
  for each row execute function public.lab_items_history_immutable();
drop trigger if exists lab_items_history_no_truncate on public.lab_items_history;
create trigger lab_items_history_no_truncate before truncate on public.lab_items_history
  for each statement execute function public.lab_items_history_immutable();

-- si registra ogni modifica, escluse quelle della sola giacenza o dello scarico (già nei movimenti)
create or replace function public.lab_items_log_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (old.data - 'qty' - 'flourUsage') is distinct from (new.data - 'qty' - 'flourUsage')
     or old.deleted is distinct from new.deleted then
    insert into public.lab_items_history (tenant_id, kind, id, changed_by, old_data, new_data, old_deleted, new_deleted)
      values (new.tenant_id, new.kind, new.id, auth.uid(), old.data, new.data, old.deleted, new.deleted);
  end if;
  return null;
end $$;
revoke execute on function public.lab_items_log_change() from public, anon, authenticated;
drop trigger if exists lab_items_history_log on public.lab_items;
create trigger lab_items_history_log after update on public.lab_items
  for each row execute function public.lab_items_log_change();

-- 4) Ritiro di adjust_stock (mai usata; reversibile con un grant) (K-8) -------------------------------
revoke execute on function public.adjust_stock(text, numeric) from public, anon, authenticated;
