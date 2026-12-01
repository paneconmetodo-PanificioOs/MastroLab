-- 0010 — Impronta HACCP v2 (più robusta) e scarico magazzino in kg o g.
-- I registri già esistenti restano in versione 1 e continuano a risultare validi;
-- i nuovi registri usano la versione 2.

alter table public.haccp_records add column if not exists hash_version smallint not null default 1;
alter table public.haccp_records drop constraint if exists haccp_records_hash_version_check;
alter table public.haccp_records add constraint haccp_records_hash_version_check check (hash_version in (1, 2));

create or replace function public.haccp_compute_hash_v2(
  p_prev text, p_tenant uuid, p_seq bigint, p_kind text, p_client_ref text, p_payload jsonb,
  p_recorded_at timestamptz, p_received_at timestamptz, p_operator text, p_account uuid, p_account_name text,
  p_id uuid, p_supersedes uuid, p_reason text
) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(
    extensions.digest(
      convert_to(
        jsonb_build_array(2, p_prev, p_tenant, p_seq, p_kind, p_client_ref, p_payload,
          to_char(p_recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          to_char(p_received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          p_operator, p_account, p_account_name, p_id, p_supersedes, p_reason)::text, 'UTF8'),
      'sha256'),
    'hex');
$$;
revoke all on function public.haccp_compute_hash_v2(text, uuid, bigint, text, text, jsonb, timestamptz, timestamptz, text, uuid, text, uuid, uuid, text) from public, anon, authenticated;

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
  v_received timestamptz := clock_timestamp();
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;

  select m.tenant_id, m.display_name into v_tenant, v_name
    from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;

  if p_client_ref is null or char_length(p_client_ref) = 0 or char_length(p_client_ref) > 80 then
    raise exception 'Riferimento della registrazione non valido';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8000 then
    raise exception 'Contenuto della registrazione non valido';
  end if;
  if p_recorded_at is null or p_recorded_at > now() + interval '1 day' then
    raise exception 'Data della registrazione non valida';
  end if;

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
    if (p_payload->>'value')::numeric not between -100 and 300 then
      raise exception 'Temperatura non plausibile';
    end if;
  elsif p_kind = 'non_conformita' then
    if jsonb_typeof(p_payload->'logRef') is distinct from 'string'
       or jsonb_typeof(p_payload->'action') is distinct from 'string' then
      raise exception 'Registrazione di non conformità non valida';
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

  v_hash := public.haccp_compute_hash_v2(v_prev, v_tenant, v_seq, p_kind, p_client_ref, p_payload,
    p_recorded_at, v_received, trim(p_declared_operator), auth.uid(), v_name, v_id, p_supersedes, p_reason);

  insert into public.haccp_records (id, tenant_id, seq, kind, client_ref, payload, recorded_at, received_at,
    declared_operator, account_user_id, account_name, supersedes_id, reason, prev_hash, hash, hash_version)
  values (v_id, v_tenant, v_seq, p_kind, p_client_ref, p_payload, p_recorded_at, v_received,
    trim(p_declared_operator), auth.uid(), v_name, p_supersedes, p_reason, v_prev, v_hash, 2);

  return v_id;
end $$;

create or replace function public.verify_haccp_chain()
returns table (ok boolean, checked bigint, first_broken_seq bigint)
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_tenant uuid;
  r record;
  v_prev text := repeat('0', 64);
  v_expected_seq bigint := 1;
  v_count bigint := 0;
  v_expected_hash text;
begin
  select m.tenant_id into v_tenant from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;

  for r in select * from public.haccp_records where tenant_id = v_tenant order by seq loop
    if r.hash_version = 2 then
      v_expected_hash := public.haccp_compute_hash_v2(r.prev_hash, r.tenant_id, r.seq, r.kind, r.client_ref, r.payload,
        r.recorded_at, r.received_at, r.declared_operator, r.account_user_id, r.account_name, r.id, r.supersedes_id, r.reason);
    else
      v_expected_hash := public.haccp_compute_hash(r.prev_hash, r.tenant_id, r.seq, r.kind, r.client_ref, r.payload,
        r.recorded_at, r.declared_operator, r.account_user_id, r.id, r.supersedes_id, r.reason);
    end if;
    if r.seq <> v_expected_seq or r.prev_hash <> v_prev or r.hash <> v_expected_hash then
      return query select false, v_count, r.seq;
      return;
    end if;
    v_prev := r.hash;
    v_expected_seq := v_expected_seq + 1;
    v_count := v_count + 1;
  end loop;
  return query select true, v_count, null::bigint;
end $$;

-- Scarico per lotto: accetta merce a kg o a g (1 kg = 1000 g). Litri e pezzi NON
-- vengono scaricati automaticamente: restano tra gli ingredienti «non collegati».
create or replace function public.consume_for_batch(p_batch_id text, p_lines jsonb, p_operator text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid; line jsonb; r record; v_need numeric; v_take numeric; v_factor numeric; v_new numeric; v_expired numeric;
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
      (select coalesce(jsonb_agg(jsonb_build_object('ingredient', m.ingredient, 'stockId', m.stock_id, 'name', m.product, 'lot', m.lot, 'expiry', m.expiry,
              'kg', round(-m.delta / coalesce((select case when lower(i.data ->> 'unit') = 'g' then 1000 else 1 end from public.lab_items i
                                                where i.tenant_id = m.tenant_id and i.kind = 'stock' and i.id = m.stock_id), 1), 3)) order by m.created_at), '[]'::jsonb)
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
         and lower(coalesce(i.data ->> 'unit', '')) in ('kg', 'g')
         and coalesce(nullif(i.data ->> 'qty', '')::numeric, 0) > 0
         and public.parse_expiry(i.data ->> 'expiry') >= current_date
       order by public.parse_expiry(i.data ->> 'expiry'), i.id
       for update
    loop
      exit when v_need <= 0;
      v_factor := case when lower(r.data ->> 'unit') = 'g' then 1000 else 1 end;
      v_take := least(v_need, round((r.data ->> 'qty')::numeric / v_factor, 3));
      if v_take <= 0 then continue; end if;
      v_new := round((r.data ->> 'qty')::numeric - v_take * v_factor, 3);
      update public.lab_items set data = jsonb_set(data, '{qty}', to_jsonb(v_new)) where tenant_id = v_tenant and kind = 'stock' and id = r.id;
      insert into public.stock_movements (tenant_id, stock_id, kind, delta, qty_after, reason, product, lot, expiry, batch_id, ingredient, operator, account_user_id, client_ref)
      values (v_tenant, r.id, 'produzione', -(v_take * v_factor), v_new, 'Produzione', r.data ->> 'name', r.data ->> 'lot', r.data ->> 'expiry', p_batch_id, line ->> 'ingredient', trim(p_operator), auth.uid(),
              'prod-' || p_batch_id || '-' || r.id || '-' || md5(coalesce(line ->> 'ingredient', '')));
      v_alloc := v_alloc || jsonb_build_object('ingredient', line ->> 'ingredient', 'stockId', r.id, 'name', r.data ->> 'name', 'lot', r.data ->> 'lot', 'expiry', r.data ->> 'expiry', 'kg', v_take);
      v_need := round(v_need - v_take, 3);
    end loop;
    if v_need > 0 then
      select coalesce(sum((i.data ->> 'qty')::numeric / case when lower(i.data ->> 'unit') = 'g' then 1000 else 1 end), 0) into v_expired from public.lab_items i
       where i.tenant_id = v_tenant and i.kind = 'stock' and not i.deleted and lower(trim(i.data ->> 'name')) = lower(trim(line ->> 'product'))
         and lower(coalesce(i.data ->> 'unit', '')) in ('kg', 'g') and public.parse_expiry(i.data ->> 'expiry') < current_date;
      v_missing := v_missing || jsonb_build_object('ingredient', line ->> 'ingredient', 'product', line ->> 'product', 'kg', v_need, 'expired_kg', round(v_expired, 3));
      v_alloc := v_alloc || jsonb_build_object('ingredient', line ->> 'ingredient', 'stockId', '', 'name', line ->> 'ingredient', 'lot', 'non collegato', 'kg', v_need, 'unmatched', true);
    end if;
  end loop;

  update public.lab_items set data = jsonb_set(data, '{flourUsage}', v_alloc) where tenant_id = v_tenant and kind = 'batch' and id = p_batch_id;
  perform set_config('panificio.stock_rpc', '', true);
  return jsonb_build_object('already', false, 'allocations', v_alloc, 'missing', v_missing);
end $$;
