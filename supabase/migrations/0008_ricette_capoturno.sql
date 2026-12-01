-- 0008 · Le ricette le modificano amministratore e capoturno; l'operatore no (applicata il 30/11/2026)
drop policy if exists lab_items_insert on public.lab_items;
create policy lab_items_insert on public.lab_items
  for insert to authenticated
  with check (public.is_member(tenant_id) and (kind <> 'recipe' or public.has_role(tenant_id, array['admin', 'capoturno'])));

drop policy if exists lab_items_update on public.lab_items;
create policy lab_items_update on public.lab_items
  for update to authenticated
  using (public.is_member(tenant_id) and (kind <> 'recipe' or public.has_role(tenant_id, array['admin', 'capoturno'])))
  with check (public.is_member(tenant_id) and (kind <> 'recipe' or public.has_role(tenant_id, array['admin', 'capoturno'])));
