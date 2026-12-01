-- 0001 · Base: laboratori, membri, stato dell'app, regole di sicurezza (applicata)
-- PanificioOS · Fase 1 · Multi-panificio con login e isolamento dei dati
-- Da incollare ed eseguire nel SQL Editor di Supabase (una sola volta).

create extension if not exists pgcrypto with schema extensions;

-- 1) Tabelle -------------------------------------------------------------

create table if not exists public.tenants (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 120),
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null check (role in ('admin', 'capoturno', 'operatore')),
  display_name  text not null check (char_length(display_name) between 2 and 80),
  created_at    timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index if not exists members_user_idx on public.members (user_id);

-- Fase 1: lo stato dell'app resta un unico documento per panificio.
-- Fase 2 lo spezzerà in tabelle (lotti, controlli HACCP, ecc.).
create table if not exists public.app_state (
  tenant_id   uuid primary key references public.tenants(id) on delete cascade,
  state       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id)
);

create or replace function public.touch_app_state()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists app_state_touch on public.app_state;
create trigger app_state_touch before insert or update on public.app_state
  for each row execute function public.touch_app_state();

-- 2) Funzioni di appoggio per le regole di sicurezza ---------------------

create or replace function public.is_member(t uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members m
    where m.tenant_id = t and m.user_id = auth.uid()
  );
$$;

create or replace function public.has_role(t uuid, roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members m
    where m.tenant_id = t and m.user_id = auth.uid() and m.role = any(roles)
  );
$$;

-- 3) Row Level Security: ognuno vede solo il proprio panificio -----------

alter table public.tenants   enable row level security;
alter table public.members   enable row level security;
alter table public.app_state enable row level security;

revoke all on public.tenants, public.members, public.app_state from anon;
grant select, update on public.tenants to authenticated;
grant select, insert, update, delete on public.members to authenticated;
grant select, insert, update on public.app_state to authenticated;

drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants
  for select to authenticated using (public.is_member(id));

drop policy if exists tenants_update on public.tenants;
create policy tenants_update on public.tenants
  for update to authenticated
  using (public.has_role(id, array['admin']))
  with check (public.has_role(id, array['admin']));

drop policy if exists members_select on public.members;
create policy members_select on public.members
  for select to authenticated using (public.is_member(tenant_id));

drop policy if exists members_admin_write on public.members;
create policy members_admin_write on public.members
  for all to authenticated
  using (public.has_role(tenant_id, array['admin']))
  with check (public.has_role(tenant_id, array['admin']));

drop policy if exists app_state_select on public.app_state;
create policy app_state_select on public.app_state
  for select to authenticated using (public.is_member(tenant_id));

drop policy if exists app_state_insert on public.app_state;
create policy app_state_insert on public.app_state
  for insert to authenticated with check (public.is_member(tenant_id));

drop policy if exists app_state_update on public.app_state;
create policy app_state_update on public.app_state
  for update to authenticated
  using (public.is_member(tenant_id))
  with check (public.is_member(tenant_id));

-- 4) Creazione del proprio panificio (primo accesso) ---------------------
-- Il nuovo utente diventa amministratore. Per ora un utente può creare
-- un solo panificio; gli altri membri li aggiunge l'amministratore.

create or replace function public.create_tenant(p_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  t uuid;
begin
  if auth.uid() is null then
    raise exception 'Accesso richiesto';
  end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then
    raise exception 'Questo account appartiene già a un panificio';
  end if;
  insert into public.tenants (name) values (trim(p_name)) returning id into t;
  insert into public.members (tenant_id, user_id, role, display_name)
    values (t, auth.uid(), 'admin', trim(p_display_name));
  return t;
end $$;

revoke all on function public.create_tenant(text, text) from public, anon;
grant execute on function public.create_tenant(text, text) to authenticated;
