-- Verifica della migrazione 0010 (impronta v2 e scarico in grammi). Si esegue nel SQL Editor:
-- tutto viene annullato alla fine e il risultato compare nel messaggio "RISULTATO_TEST". Non lascia dati.
do $$
declare
  u1 uuid := gen_random_uuid();
  t1 uuid; n int; q numeric; q2 numeric; res text := ''; j jsonb; id1 uuid; id2 uuid; v int; c record;
  v1id uuid := gen_random_uuid(); v1payload jsonb := '{"area":"Cella","value":4,"min":0,"max":5}'; v1ts timestamptz := now() - interval '2 days';
begin
  insert into auth.users (id, email) values (u1,'v10@test.invalid');
  insert into public.tenants (name) values ('Prova 0010') returning id into t1;
  insert into public.members (tenant_id, user_id, role, display_name) values (t1,u1,'admin','Admin Prova');
  insert into public.lab_items (tenant_id, kind, id, data) values
    (t1,'stock','sSale','{"id":"sSale","name":"Sale","unit":"g","qty":2000,"lot":"LS","expiry":"01/01/2035","operator":"Mario"}'),
    (t1,'stock','sFar1','{"id":"sFar1","name":"Farina","unit":"g","qty":300,"lot":"LF1","expiry":"01/01/2030","operator":"Mario"}'),
    (t1,'stock','sFar2','{"id":"sFar2","name":"Farina","unit":"kg","qty":5,"lot":"LF2","expiry":"01/01/2031","operator":"Mario"}'),
    (t1,'stock','sLatte','{"id":"sLatte","name":"Latte","unit":"l","qty":10,"lot":"LL","expiry":"01/01/2035","operator":"Mario"}'),
    (t1,'batch','b1','{"id":"b1"}'),(t1,'batch','b2','{"id":"b2"}');

  -- un registro in versione 1, scritto come prima della 0010
  insert into public.haccp_records (id, tenant_id, seq, kind, client_ref, payload, recorded_at, received_at, declared_operator,
    account_user_id, account_name, supersedes_id, reason, prev_hash, hash, hash_version)
  values (v1id, t1, 1, 'temperatura', 'v1-ref', v1payload, v1ts, v1ts, 'Mario', u1, 'Admin Prova', null, null, repeat('0',64),
    public.haccp_compute_hash(repeat('0',64), t1, 1, 'temperatura', 'v1-ref', v1payload, v1ts, 'Mario', u1, v1id, null, null), 1);

  perform set_config('request.jwt.claims', json_build_object('sub',u1,'role','authenticated')::text, true);
  set local role authenticated;

  id1 := public.add_haccp_record('temperatura','v2-ref','{"area":"Cella","value":3,"min":0,"max":5}'::jsonb, now(), 'Luca');
  select hash_version into v from public.haccp_records where id = id1;
  res := res || format('1. Nuova registrazione: versione impronta %s (atteso 2)', v) || E'\n';
  select count(*) into n from public.haccp_records where tenant_id = t1 and hash_version = 1;
  res := res || format('2. Registrazioni precedenti restano in versione 1: %s (atteso 1)', n) || E'\n';
  select * into c from public.verify_haccp_chain();
  res := res || format('3. Catena mista v1 + v2: ok=%s, controllate=%s (atteso true, 2)', c.ok, c.checked) || E'\n';
  id2 := public.add_haccp_record('temperatura','v2-ref','{"area":"Cella","value":3,"min":0,"max":5}'::jsonb, now(), 'Luca');
  select count(*) into n from public.haccp_records where tenant_id = t1 and client_ref = 'v2-ref';
  res := res || format('4. Stesso client_ref inviato due volte: id uguale=%s, righe=%s (atteso true, 1)', id1 = id2, n) || E'\n';

  begin perform public.add_haccp_record('temperatura', repeat('x',81), '{"area":"C","value":3,"min":0,"max":5}'::jsonb, now(), 'Luca'); res := res || '5. Riferimento troppo lungo: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '5. Riferimento troppo lungo: rifiutato' || E'\n'; end;
  begin perform public.add_haccp_record('temperatura','r6','[1,2]'::jsonb, now(), 'Luca'); res := res || '6. Contenuto non oggetto: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '6. Contenuto non oggetto: rifiutato' || E'\n'; end;
  begin perform public.add_haccp_record('temperatura','r7','{"area":"C","value":3,"min":0,"max":5}'::jsonb, now() + interval '10 days', 'Luca'); res := res || '7. Data nel futuro: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '7. Data nel futuro: rifiutata' || E'\n'; end;
  begin perform public.add_haccp_record('temperatura','r8','{"area":"C","value":500,"min":0,"max":5}'::jsonb, now(), 'Luca'); res := res || '8. Temperatura 500 °C: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '8. Temperatura 500 °C: rifiutata' || E'\n'; end;
  begin perform public.add_haccp_record('non_conformita','r9','{"action":"x"}'::jsonb, now(), 'Luca'); res := res || '9. Non conformità senza riferimento: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '9. Non conformità senza riferimento: rifiutata' || E'\n'; end;

  -- scarico in grammi: 0,5 kg di sale da una giacenza di 2000 g
  j := public.consume_for_batch('b1','[{"ingredient":"Sale","product":"Sale","kg":0.5},{"ingredient":"Farina","product":"Farina","kg":1},{"ingredient":"Latte","product":"Latte","kg":1}]'::jsonb,'Oper');
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id = t1 and id = 'sSale';
  res := res || format('10. 0,5 kg da 2000 g di sale: giacenza %s g (atteso 1500)', q) || E'\n';
  select -delta into q from public.stock_movements where tenant_id = t1 and stock_id = 'sSale' and batch_id = 'b1';
  res := res || format('11. Movimento registrato in unità della merce: %s g (atteso 500)', q) || E'\n';
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id = t1 and id = 'sFar1';
  select (data->>'qty')::numeric into q2 from public.lab_items where tenant_id = t1 and id = 'sFar2';
  res := res || format('12. 1 kg di farina da 300 g + 5 kg: restano %s g e %s kg (atteso 0 e 4.3)', q, q2) || E'\n';
  res := res || format('13. Latte (litri) non scaricato: mancano %s kg, giacenza latte %s (atteso 1 e 10)', j->'missing'->0->>'kg',
    (select (data->>'qty')::numeric from public.lab_items where tenant_id = t1 and id = 'sLatte')) || E'\n';
  j := public.consume_for_batch('b1','[{"ingredient":"Sale","product":"Sale","kg":0.5}]'::jsonb,'Oper');
  res := res || format('14. Ripetizione sullo stesso lotto: already=%s, kg di sale riletti=%s (atteso true, 0.5)', j->>'already',
    (select x->>'kg' from jsonb_array_elements(j->'allocations') x where x->>'name' = 'Sale' limit 1)) || E'\n';

  reset role;

  -- manomissioni (con i blocchi di immutabilità sospesi solo dentro questa prova annullata)
  alter table public.haccp_records disable trigger user;
  update public.haccp_records set received_at = received_at + interval '1 minute' where id = id1;
  select * into c from public.verify_haccp_chain();
  res := res || format('15. Data di ricezione alterata (v2): ok=%s, primo errore alla riga %s (atteso false, 2)', c.ok, c.first_broken_seq) || E'\n';
  update public.haccp_records set received_at = received_at - interval '1 minute' where id = id1;
  update public.haccp_records set account_name = 'Altro nome' where id = id1;
  select * into c from public.verify_haccp_chain();
  res := res || format('16. Nome account alterato (v2): ok=%s, riga %s (atteso false, 2)', c.ok, c.first_broken_seq) || E'\n';
  update public.haccp_records set account_name = 'Admin Prova' where id = id1;
  update public.haccp_records set payload = '{"area":"Cella","value":9,"min":0,"max":5}'::jsonb where id = v1id;
  select * into c from public.verify_haccp_chain();
  res := res || format('17. Contenuto di un registro v1 alterato: ok=%s, riga %s (atteso false, 1)', c.ok, c.first_broken_seq) || E'\n';
  alter table public.haccp_records enable trigger user;

  raise exception E'RISULTATO_TEST (tutto annullato)\n%', res;
end $$;
