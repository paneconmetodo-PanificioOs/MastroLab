-- Verifica della migrazione 0013 (abbonamento, ruoli sui registri, storico, limite sul passato, adjust_stock).
-- Si esegue nel SQL Editor o con psql: tutto viene annullato e il risultato compare in "RISULTATO_TEST".
do $$
declare
  ua uuid := gen_random_uuid(); uc uuid := gen_random_uuid(); uo uuid := gen_random_uuid(); un uuid := gen_random_uuid();
  t1 uuid; t3 uuid; rid uuid; rid_admin uuid; n int; ok boolean; res text := ''; msg text; s text; u timestamptz;
begin
  insert into auth.users (id, email) values (ua,'a@t13.invalid'),(uc,'c@t13.invalid'),(uo,'o@t13.invalid'),(un,'n@t13.invalid');
  insert into public.tenants (name, plan_status) values ('Prova 0013', 'attivo') returning id into t1;
  insert into public.members (tenant_id, user_id, role, display_name) values
    (t1,ua,'admin','Admin Prova'),(t1,uc,'capoturno','Resp Prova'),(t1,uo,'operatore','Oper Prova');
  insert into public.lab_items (tenant_id, kind, id, data) values
    (t1,'stock','s1','{"id":"s1","name":"Farina 0","unit":"kg","qty":10,"lot":"L1","expiry":"01/01/2035","supplier":"Molino A","operator":"Mario"}');

  -- AMMINISTRATORE: un controllo di temperatura
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  rid_admin := public.add_haccp_record('temperatura','a1','{"area":"Frigo 1","value":3,"min":0,"max":4}'::jsonb, now(), 'Admin');
  reset role;

  -- OPERATORE
  perform set_config('request.jwt.claims', json_build_object('sub',uo,'role','authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.add_haccp_record('temperatura','o-r1','{"area":"Frigo 1","value":5,"min":0,"max":4}'::jsonb, now(), 'Oper', rid_admin, 'errore');
    res := res || '1. Operatore rettifica registro altrui: ACCETTATO (atteso respinto)' || E'\n';
  exception when others then res := res || '1. Operatore rettifica registro altrui: respinto (atteso respinto)' || E'\n'; end;
  rid := public.add_haccp_record('temperatura','o1','{"area":"Frigo 2","value":2,"min":0,"max":4}'::jsonb, now(), 'Oper');
  begin
    perform public.add_haccp_record('temperatura','o-r2','{"area":"Frigo 2","value":2.5,"min":0,"max":4}'::jsonb, now(), 'Oper', rid, 'letto male');
    res := res || '2. Operatore rettifica il proprio controllo recente: accettato (atteso accettato)' || E'\n';
  exception when others then res := res || '2. Operatore rettifica il proprio controllo recente: RESPINTO ' || sqlerrm || E'\n'; end;
  begin
    perform public.add_haccp_record('non_conformita','o-rc','{"logRef":"richiamo:R1","type":"richiamo","recallId":"R1","event":"chiusura","action":"Richiamo: chiusura"}'::jsonb, now(), 'Oper');
    res := res || '3. Operatore chiude un richiamo: ACCETTATO (atteso respinto)' || E'\n';
  exception when others then res := res || '3. Operatore chiude un richiamo: respinto (atteso respinto)' || E'\n'; end;
  begin
    perform public.add_haccp_record('sanificazione','o-s','{"x":1}'::jsonb, now(), 'Oper');
    res := res || '4. Tipo sanificazione libero: ACCETTATO (atteso respinto)' || E'\n';
  exception when others then res := res || '4. Tipo sanificazione libero: respinto (atteso respinto)' || E'\n'; end;
  begin
    perform public.add_haccp_record('temperatura','o-old','{"area":"Frigo 2","value":2,"min":0,"max":4}'::jsonb, now() - interval '2 years', 'Oper');
    res := res || '5. Registrazione datata 2 anni prima: ACCETTATA (atteso respinta)' || E'\n';
  exception when others then res := res || '5. Registrazione datata 2 anni prima: respinta (atteso respinta)' || E'\n'; end;
  perform public.add_haccp_record('non_conformita','o-nc','{"logRef":"t:o1","action":"Spostata la merce"}'::jsonb, now(), 'Oper');
  res := res || '6. Operatore registra azione correttiva: accettata (atteso accettata)' || E'\n';
  -- modifica dell'identità di un lotto: resta nello storico
  update public.lab_items set data = data || '{"lot":"X9","supplier":"Altro"}'::jsonb where tenant_id=t1 and kind='stock' and id='s1';
  update public.lab_items set deleted = true where tenant_id=t1 and kind='stock' and id='s1';
  begin
    perform public.adjust_stock('s1', 5);
    res := res || '8. adjust_stock eseguibile: SI (atteso no)' || E'\n';
  exception when others then res := res || '8. adjust_stock eseguibile: no (atteso no)' || E'\n'; end;
  reset role;
  select count(*) into n from public.lab_items_history where tenant_id=t1 and id='s1';
  res := res || format('7. Storico dopo modifica lotto e cancellazione: %s righe (atteso 2)', n) || E'\n';
  select old_data->>'lot' || '>' || (new_data->>'lot') into s from public.lab_items_history where tenant_id=t1 and id='s1' order by seq limit 1;
  res := res || format('7b. Lotto prima>dopo nello storico: %s (atteso L1>X9)', s) || E'\n';

  -- RESPONSABILE: richiamo e rettifica di un registro altrui
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  set local role authenticated;
  perform public.add_haccp_record('non_conformita','c-rc','{"logRef":"richiamo:R1","type":"richiamo","recallId":"R1","event":"apertura","action":"Richiamo: apertura"}'::jsonb, now(), 'Resp');
  perform public.add_haccp_record('temperatura','c-r1','{"area":"Frigo 1","value":3.5,"min":0,"max":4}'::jsonb, now(), 'Resp', rid_admin, 'taratura');
  res := res || '9. Responsabile apre richiamo e rettifica registro altrui: accettati (atteso accettati)' || E'\n';
  reset role;

  -- AMMINISTRATORE: abbonamento non modificabile, nome sì
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  begin
    update public.tenants set plan_status = 'attivo', active_until = null where id = t1;
    res := res || '10. Admin cambia il proprio abbonamento: POSSIBILE (atteso no)' || E'\n';
  exception when others then res := res || '10. Admin cambia il proprio abbonamento: no (atteso no)' || E'\n'; end;
  update public.tenants set name = 'Prova 0013 bis' where id = t1;
  get diagnostics n = row_count;
  res := res || format('11. Admin cambia il nome: righe %s (atteso 1)', n) || E'\n';
  begin
    perform public.set_tenant_plan(t1, 'attivo', null);
    res := res || '12. Admin usa set_tenant_plan: POSSIBILE (atteso no)' || E'\n';
  exception when others then res := res || '12. Admin usa set_tenant_plan: no (atteso no)' || E'\n'; end;
  reset role;

  -- PROVA SCADUTA
  perform public.set_tenant_plan(t1, 'prova', now() - interval '1 minute');
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.add_haccp_record('temperatura','c-x','{"area":"Frigo 1","value":3,"min":0,"max":4}'::jsonb, now(), 'Resp');
    res := res || '13. Prova scaduta: registro ACCETTATO (atteso respinto)' || E'\n';
  exception when others then res := res || '13. Prova scaduta: registro respinto (atteso respinto)' || E'\n'; msg := sqlerrm; end;
  begin
    insert into public.lab_items (tenant_id, kind, id, data) values (t1,'note','n1','{"id":"n1","text":"x"}');
    res := res || '14. Prova scaduta: nota ACCETTATA (atteso respinta)' || E'\n';
  exception when others then res := res || '14. Prova scaduta: nota respinta (atteso respinta)' || E'\n'; end;
  select count(*) into n from public.haccp_records where tenant_id = t1;
  res := res || format('15. Prova scaduta: registri ancora leggibili %s (atteso 6)', n) || E'\n';
  reset role;
  res := res || '16. Messaggio: ' || coalesce(msg,'-') || E'\n';
  perform public.set_tenant_plan(t1, 'attivo', '2027-12-31');
  select public.tenant_writable(t1) into ok;
  res := res || format('17. Dopo l''attivazione si scrive: %s (atteso true)', ok) || E'\n';

  -- NUOVO LABORATORIO: prova di 7 giorni automatica
  perform set_config('request.jwt.claims', json_build_object('sub',un,'role','authenticated')::text, true);
  set local role authenticated;
  t3 := public.create_tenant('Forno Nuovo', 'Titolare');
  reset role;
  select plan_status, active_until into s, u from public.tenants where id = t3;
  res := res || format('18. Nuovo laboratorio: stato %s, scade tra %s giorni (atteso prova, 7)', s, round(extract(epoch from (u - now()))/86400)) || E'\n';

  raise exception E'RISULTATO_TEST (tutto annullato)\n%', res;
end $$;
