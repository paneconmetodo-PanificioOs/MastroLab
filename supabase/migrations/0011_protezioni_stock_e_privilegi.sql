-- 0011 — Protezioni aggiuntive (RC2).
-- 1) La giacenza e lo scarico di produzione si scrivono solo dalle funzioni: il "permesso" di transazione
--    da solo non basta più, serve anche che a scrivere sia il proprietario delle funzioni e non l'utente.
-- 2) Privilegi sulle tabelle ridotti al necessario (niente TRUNCATE/REFERENCES/TRIGGER agli utenti;
--    i membri si aggiungono solo con inviti e creazione del panificio; app_state diventa di sola lettura).
-- 3) Funzioni interne non richiamabili da anon/utenti; indice sul collegamento delle rettifiche.
-- Nessun dato viene modificato.

-- 1) Guardia su lab_items ----------------------------------------------------------------------------
create or replace function public.lab_items_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  via_function boolean :=
    coalesce(current_setting('panificio.stock_rpc', true), '') = 'on'
    and current_user not in ('authenticated', 'anon', 'authenticator');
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

-- 2) Privilegi sulle tabelle --------------------------------------------------------------------------
revoke truncate, references, trigger on public.tenants, public.members, public.app_state from anon, authenticated;

-- membri: nessun inserimento diretto (entrano da accept_invite / create_tenant); l'amministratore cambia solo il ruolo o toglie
revoke insert, update on public.members from authenticated;
grant update (role) on public.members to authenticated;

drop policy if exists members_admin_write on public.members;
drop policy if exists members_admin_update on public.members;
create policy members_admin_update on public.members
  for update to authenticated
  using (public.has_role(tenant_id, array['admin']))
  with check (public.has_role(tenant_id, array['admin']));
drop policy if exists members_admin_delete on public.members;
create policy members_admin_delete on public.members
  for delete to authenticated
  using (public.has_role(tenant_id, array['admin']));

-- vecchio contenitore unico: resta leggibile, non più scrivibile dagli utenti
revoke insert, update on public.app_state from authenticated;

-- 3) Funzioni interne ---------------------------------------------------------------------------------
revoke execute on function public.lab_items_guard(), public.haccp_records_immutable(),
  public.stock_movements_immutable(), public.touch_app_state(), public.touch_lab_item()
  from public, anon, authenticated;
revoke execute on function public.haccp_compute_hash(text, uuid, bigint, text, text, jsonb, timestamptz, text, uuid, uuid, uuid, text) from public, anon;
revoke execute on function public.parse_expiry(text) from public, anon;
grant execute on function public.parse_expiry(text) to authenticated;

-- 4) Indice per le rettifiche (collegamento al registro corretto)
create index if not exists haccp_records_supersedes_idx on public.haccp_records (supersedes_id) where supersedes_id is not null;
