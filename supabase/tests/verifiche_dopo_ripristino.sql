-- Controlli da eseguire nel SQL Editor DOPO un ripristino (o ogni mese): non modificano nulla.
-- Per ogni panificio: la catena dei registri HACCP deve risultare valida e, per ogni articolo di magazzino,
-- la giacenza deve coincidere con la somma dei movimenti. Il risultato compare nel messaggio "RISULTATO_TEST".
do $$
declare m record; c record; res text := ''; r2 record; problemi int := 0;
begin
  for m in select distinct on (tenant_id) tenant_id, user_id from public.members order by tenant_id loop
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select * into c from public.verify_haccp_chain();
    reset role;
    if not c.ok then problemi := problemi + 1; end if;
    res := res || format('Panificio %s: catena registri %s (%s registrazioni controllate)%s', left(m.tenant_id::text, 8), case when c.ok then 'VALIDA' else 'NON VALIDA' end, c.checked, E'\n');
  end loop;
  for r2 in
    select s.tenant_id, s.data ->> 'name' nome, coalesce((s.data ->> 'qty')::numeric, 0) giacenza,
      (select coalesce(sum(delta), 0) from public.stock_movements x where x.tenant_id = s.tenant_id and x.stock_id = s.id) somma
    from public.lab_items s where s.kind = 'stock' and not s.deleted
  loop
    if r2.giacenza <> r2.somma then
      problemi := problemi + 1;
      res := res || format('DIFFERENZA: %s (panificio %s): giacenza %s, somma movimenti %s%s', r2.nome, left(r2.tenant_id::text, 8), r2.giacenza, r2.somma, E'\n');
    end if;
  end loop;
  res := res || case when problemi = 0 then 'ESITO: tutto coerente.' else format('ESITO: %s problema/i da controllare.', problemi) end;
  raise exception 'RISULTATO_TEST%', E'\n' || res;
end $$;
