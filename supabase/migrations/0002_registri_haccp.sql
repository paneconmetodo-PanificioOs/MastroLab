-- PanificioOS · Fase 2 · Registri HACCP a prova di manomissione
-- Da eseguire nel SQL Editor di Supabase DOPO schema.sql (una sola volta).
--
-- Principi:
--  * un registro non si modifica e non si cancella: si aggiunge una rettifica che rimanda al record originale;
--  * ogni record ha il momento dichiarato dal dispositivo (recorded_at) e quello di ricezione del server (received_at);
--  * ogni record è collegato al precedente con un'impronta (hash): se qualcuno altera lo storico, la verifica lo segnala;
--  * chi ha scritto è sempre l'account autenticato (verificato dal server) + il nome dell'operatore dichiarato sul tablet;
--  * nessun record viene mai cancellato in automatico.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.haccp_records (
  id                 uuid primary key,
  tenant_id          uuid not null references public.tenants(id) on delete restrict,
  seq                bigint not null,
  kind               text not null check (kind in ('temperatura','ricevimento_merci','sanificazione','non_conformita','formazione')),
  client_ref         text not null check (char_length(client_ref) between 1 and 80),
  payload            jsonb not null,
  recorded_at        timestamptz not null,
  received_at        timestamptz not null default now(),
  declared_operator  text not null check (char_length(declared_operator) between 2 and 80),
  account_user_id    uuid not null,
  account_name       text not null,
  supersedes_id      uuid references public.haccp_records(id),
  reason             text check (reason is null or char_length(reason) between 3 and 500),
  prev_hash          text not null,
  hash               text not null,
  unique (tenant_id, seq),
  unique (tenant_id, client_ref),
  check ((supersedes_id is null) = (reason is null))
);
create index if not exists haccp_records_kind_idx on public.haccp_records (tenant_id, kind, recorded_at desc);

-- Impronta di un record (usata sia alla scrittura sia alla verifica).
create or replace function public.haccp_compute_hash(
  p_prev text, p_tenant uuid, p_seq bigint, p_kind text, p_client_ref text, p_payload jsonb,
  p_recorded_at timestamptz, p_operator text, p_account uuid, p_id uuid,
  p_supersedes uuid, p_reason text
) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(
    extensions.digest(
      convert_to(concat_ws('|', p_prev, p_tenant::text, p_seq::text, p_kind, p_client_ref, p_payload::text,
        to_char(p_recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        p_operator, p_account::text, p_id::text, coalesce(p_supersedes::text, ''), coalesce(p_reason, '')), 'UTF8'),
      'sha256'),
    'hex');
$$;

-- Nessuna modifica o cancellazione, per nessuno.
create or replace function public.haccp_records_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'I registri HACCP non sono modificabili né cancellabili: inserisci una rettifica.';
end $$;

drop trigger if exists haccp_records_no_change on public.haccp_records;
create trigger haccp_records_no_change before update or delete on public.haccp_records
  for each row execute function public.haccp_records_immutable();
drop trigger if exists haccp_records_no_truncate on public.haccp_records;
create trigger haccp_records_no_truncate before truncate on public.haccp_records
  for each statement execute function public.haccp_records_immutable();

-- Sicurezza: solo lettura ai membri del panificio; la scrittura passa dalla funzione qui sotto.
alter table public.haccp_records enable row level security;
revoke all on public.haccp_records from anon, authenticated;
grant select on public.haccp_records to authenticated;

drop policy if exists haccp_records_select on public.haccp_records;
create policy haccp_records_select on public.haccp_records
  for select to authenticated using (public.is_member(tenant_id));

-- Inserimento di un record (idempotente: lo stesso client_ref non crea duplicati).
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
  v_existing uuid;
  v_seq bigint;
  v_prev text;
  v_id uuid := gen_random_uuid();
  v_hash text;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;

  select m.tenant_id, m.display_name into v_tenant, v_name
    from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;

  -- Un solo inserimento alla volta per panificio: la catena resta ordinata.
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text, 0));

  select r.id into v_existing from public.haccp_records r
    where r.tenant_id = v_tenant and r.client_ref = p_client_ref;
  if v_existing is not null then return v_existing; end if;

  if p_kind = 'temperatura' then
    if jsonb_typeof(p_payload->'area') is distinct from 'string'
       or jsonb_typeof(p_payload->'value') is distinct from 'number'
       or jsonb_typeof(p_payload->'min') is distinct from 'number'
       or jsonb_typeof(p_payload->'max') is distinct from 'number' then
      raise exception 'Registrazione di temperatura non valida';
    end if;
  end if;

  if p_supersedes is not null and not exists (
    select 1 from public.haccp_records r where r.id = p_supersedes and r.tenant_id = v_tenant
  ) then
    raise exception 'Record da rettificare non trovato';
  end if;

  select r.seq, r.hash into v_seq, v_prev from public.haccp_records r
    where r.tenant_id = v_tenant order by r.seq desc limit 1;
  v_seq := coalesce(v_seq, 0) + 1;
  v_prev := coalesce(v_prev, repeat('0', 64));

  v_hash := public.haccp_compute_hash(v_prev, v_tenant, v_seq, p_kind, p_client_ref, p_payload,
    p_recorded_at, trim(p_declared_operator), auth.uid(), v_id, p_supersedes, p_reason);

  insert into public.haccp_records (id, tenant_id, seq, kind, client_ref, payload, recorded_at,
    declared_operator, account_user_id, account_name, supersedes_id, reason, prev_hash, hash)
  values (v_id, v_tenant, v_seq, p_kind, p_client_ref, p_payload, p_recorded_at,
    trim(p_declared_operator), auth.uid(), v_name, p_supersedes, p_reason, v_prev, v_hash);

  return v_id;
end $$;

revoke all on function public.add_haccp_record(text, text, jsonb, timestamptz, text, uuid, text) from public, anon;
grant execute on function public.add_haccp_record(text, text, jsonb, timestamptz, text, uuid, text) to authenticated;

-- Verifica dell'integrità dello storico: ok = true se nessun record è stato alterato.
create or replace function public.verify_haccp_chain()
returns table (ok boolean, checked bigint, first_broken_seq bigint)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_tenant uuid;
  r record;
  v_prev text := repeat('0', 64);
  v_expected_seq bigint := 1;
  v_count bigint := 0;
begin
  select m.tenant_id into v_tenant from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;

  for r in select * from public.haccp_records where tenant_id = v_tenant order by seq loop
    if r.seq <> v_expected_seq or r.prev_hash <> v_prev or r.hash <> public.haccp_compute_hash(
         r.prev_hash, r.tenant_id, r.seq, r.kind, r.client_ref, r.payload, r.recorded_at,
         r.declared_operator, r.account_user_id, r.id, r.supersedes_id, r.reason) then
      return query select false, v_count, r.seq;
      return;
    end if;
    v_prev := r.hash;
    v_expected_seq := v_expected_seq + 1;
    v_count := v_count + 1;
  end loop;
  return query select true, v_count, null::bigint;
end $$;

revoke all on function public.verify_haccp_chain() from public, anon;
grant execute on function public.verify_haccp_chain() to authenticated;
