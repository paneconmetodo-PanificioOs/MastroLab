-- PanificioOS · Fase 5 · Dati a righe (lab_items), permessi sulle ricette e giacenze atomiche
-- GIÀ APPLICATO al progetto "PanificioOs" il 30/11/2026. Serve solo per ricostruire un progetto da zero
-- (eseguirlo dopo schema.sql, fase2_registri.sql, fase3_configurazione.sql e fase4_normative.sql).

create table if not exists public.lab_items (
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  kind        text not null check (kind in ('recipe', 'batch', 'stock', 'return', 'note', 'feeding')),
  id          text not null check (char_length(id) between 1 and 80),
  data        jsonb not null,
  deleted     boolean not null default false,
  pos         bigint generated always as identity,
  created_at  timestamptz not null default clock_timestamp(),
  updated_at  timestamptz not null default clock_timestamp(),
  updated_by  uuid,
  primary key (tenant_id, kind, id)
);
create index if not exists lab_items_sync_idx on public.lab_items (tenant_id, updated_at);

create or replace function public.touch_lab_item()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

drop trigger if exists lab_items_touch on public.lab_items;
create trigger lab_items_touch before insert or update on public.lab_items
  for each row execute function public.touch_lab_item();

alter table public.lab_items enable row level security;
revoke all on public.lab_items from anon, authenticated;
grant select, insert, update on public.lab_items to authenticated;

drop policy if exists lab_items_select on public.lab_items;
create policy lab_items_select on public.lab_items
  for select to authenticated using (public.is_member(tenant_id));

-- Le ricette le modifica solo l'amministratore; tutto il resto qualunque membro del laboratorio.
drop policy if exists lab_items_insert on public.lab_items;
create policy lab_items_insert on public.lab_items
  for insert to authenticated
  with check (public.is_member(tenant_id) and (kind <> 'recipe' or public.has_role(tenant_id, array['admin'])));

drop policy if exists lab_items_update on public.lab_items;
create policy lab_items_update on public.lab_items
  for update to authenticated
  using (public.is_member(tenant_id) and (kind <> 'recipe' or public.has_role(tenant_id, array['admin'])))
  with check (public.is_member(tenant_id) and (kind <> 'recipe' or public.has_role(tenant_id, array['admin'])));

-- Variazione atomica della giacenza: due scarichi contemporanei si sommano, non si sovrascrivono.
create or replace function public.adjust_stock(p_id text, p_delta numeric)
returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid;
  v_qty numeric;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  select m.tenant_id into v_tenant from public.members m where m.user_id = auth.uid() limit 1;
  if v_tenant is null then raise exception 'Nessun panificio associato a questo account'; end if;

  update public.lab_items
     set data = jsonb_set(data, '{qty}', to_jsonb(greatest(0, round(coalesce((data ->> 'qty')::numeric, 0) + p_delta, 1))))
   where tenant_id = v_tenant and kind = 'stock' and id = p_id and not deleted
   returning (data ->> 'qty')::numeric into v_qty;
  if not found then raise exception 'Articolo di magazzino non trovato'; end if;
  return v_qty;
end $$;

revoke all on function public.adjust_stock(text, numeric) from public, anon;
grant execute on function public.adjust_stock(text, numeric) to authenticated;

-- Migrazione una tantum dei dati già salvati nel vecchio documento unico (app_state).
insert into public.lab_items (tenant_id, kind, id, data)
select s.tenant_id, m.kind, coalesce(e.elem ->> 'id', md5(e.elem::text)), e.elem
from public.app_state s
cross join (values ('recipe', 'recipes', false), ('batch', 'batches', false), ('stock', 'stock', true),
                   ('return', 'returns', true), ('note', 'notes', true), ('feeding', 'feedings', true)) as m(kind, key, reversed)
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(s.state -> m.key) = 'array' then s.state -> m.key else '[]'::jsonb end
) with ordinality as e(elem, ord)
order by s.tenant_id, m.kind, case when m.reversed then -e.ord else e.ord end
on conflict (tenant_id, kind, id) do nothing;
