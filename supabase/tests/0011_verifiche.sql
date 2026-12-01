-- Verifica della migrazione 0011 (protezioni giacenza e privilegi). Si esegue nel SQL Editor:
-- tutto viene annullato alla fine e il risultato compare nel messaggio "RISULTATO_TEST". Non lascia dati.
do $$
declare
  ua uuid := gen_random_uuid(); uc uuid := gen_random_uuid(); uo uuid := gen_random_uuid(); ux uuid := gen_random_uuid();
  t1 uuid; t2 uuid; n int; q numeric; res text := ''; j jsonb; rows int;
begin
  insert into auth.users (id, email) values (ua,'a@t11.invalid'),(uc,'c@t11.invalid'),(uo,'o@t11.invalid'),(ux,'x@t11.invalid');
  insert into public.tenants (name) values ('Prova 0011 A') returning id into t1;
  insert into public.tenants (name) values ('Prova 0011 B') returning id into t2;
  insert into public.members (tenant_id, user_id, role, display_name) values
    (t1,ua,'admin','Admin Prova'),(t1,uc,'capoturno','Resp Prova'),(t1,uo,'operatore','Oper Prova'),(t2,ux,'admin','Admin Altro');
  insert into public.lab_items (tenant_id, kind, id, data) values
    (t1,'stock','sSale','{"id":"sSale","name":"Sale","unit":"g","qty":2000,"lot":"LS","expiry":"01/01/2035","operator":"Mario"}'),
    (t1,'batch','b1','{"id":"b1"}');
  insert into public.app_state (tenant_id, state) values (t1, '{}'::jsonb);

  -- OPERATORE
  perform set_config('request.jwt.claims', json_build_object('sub',uo,'role','authenticated')::text, true);
  set local role authenticated;

  -- 1. tentativo di aggiramento: permesso di transazione impostato a mano, poi scrittura diretta
  perform set_config('panificio.stock_rpc','on',true);
  update public.lab_items set data = jsonb_set(data,'{qty}','999999') where tenant_id = t1 and id = 'sSale';
  update public.lab_items set data = jsonb_set(data,'{flourUsage}','[{"fake":true}]') where tenant_id = t1 and id = 'b1';
  perform set_config('panificio.stock_rpc','',true);
  reset role;
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id=t1 and id='sSale';
  res := res || format('1. Aggiramento con permesso manuale: giacenza %s (atteso 2000)', q) || E'\n';
  select count(*) into n from public.lab_items where tenant_id=t1 and id='b1' and data ? 'flourUsage';
  res := res || format('2. Scarico produzione scritto a mano su b1: %s righe (atteso 0)', n) || E'\n';

  -- 4. funzione ufficiale: carico dell'operatore funziona
  perform set_config('request.jwt.claims', json_build_object('sub',uo,'role','authenticated')::text, true);
  set local role authenticated;
  j := public.record_stock_movement('sSale','carico',500,null,'Oper','m1');
  res := res || format('4. Carico tramite funzione: giacenza %s (atteso 2500)', j->>'qty') || E'\n';
  begin perform public.record_stock_movement('sSale','rettifica',-100,'conteggio','Oper','m2'); res := res || '5. Rettifica da operatore: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '5. Rettifica da operatore: rifiutata' || E'\n'; end;
  j := public.consume_for_batch('b1','[{"ingredient":"Sale","product":"Sale","kg":0.5}]'::jsonb,'Oper');
  reset role;
  select count(*) into n from public.lab_items where tenant_id=t1 and id='b1' and data ? 'flourUsage';
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id=t1 and id='sSale';
  res := res || format('6. Scarico di produzione tramite funzione: flourUsage scritto=%s, giacenza=%s (atteso 1, 2000)', n, q) || E'\n';

  -- 3. lo scarico scritto dalla funzione non si sostituisce né si cancella a mano, nemmeno con il permesso manuale
  set local role authenticated;
  perform set_config('panificio.stock_rpc','on',true);
  update public.lab_items set data = jsonb_set(data,'{flourUsage}','[{"fake":true}]') where tenant_id = t1 and id = 'b1';
  update public.lab_items set data = data - 'flourUsage' where tenant_id = t1 and id = 'b1';
  perform set_config('panificio.stock_rpc','',true);
  reset role;
  select count(*) into n from public.lab_items where tenant_id=t1 and id='b1' and data->'flourUsage'->0 ? 'fake';
  res := res || format('3a. Scarico sostituito a mano: %s (atteso 0)', n) || E'\n';
  select count(*) into n from public.lab_items where tenant_id=t1 and id='b1' and jsonb_array_length(data->'flourUsage') = 1;
  res := res || format('3b. Scarico originale ancora presente: %s (atteso 1)', n) || E'\n';

  -- OPERATORE sui membri e tabelle
  set local role authenticated;
  res := res || format('7. Utente può svuotare members/app_state/tenants: %s (atteso false)', has_table_privilege('authenticated','public.members','truncate') or has_table_privilege('authenticated','public.app_state','truncate') or has_table_privilege('authenticated','public.tenants','truncate')) || E'\n';
  res := res || format('8. Utente può inserire direttamente in members: %s (atteso false)', has_table_privilege('authenticated','public.members','insert')) || E'\n';
  update public.members set role = 'admin' where tenant_id = t1 and user_id = uo;
  get diagnostics rows = row_count;
  res := res || format('9. Operatore si promuove: righe modificate %s (atteso 0)', rows) || E'\n';
  delete from public.members where tenant_id = t1 and user_id = uc;
  get diagnostics rows = row_count;
  res := res || format('10. Operatore elimina un membro: righe eliminate %s (atteso 0)', rows) || E'\n';
  begin update public.app_state set state = '{"x":1}' where tenant_id = t1; res := res || '11. Scrittura su app_state: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '11. Scrittura su app_state: rifiutata' || E'\n'; end;
  res := res || format('12. Utente può eseguire le funzioni interne: %s (atteso false)', has_function_privilege('authenticated','public.lab_items_guard()','execute') or has_function_privilege('authenticated','public.touch_lab_item()','execute')) || E'\n';
  reset role;

  -- RESPONSABILE: rettifica ammessa
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  set local role authenticated;
  j := public.record_stock_movement('sSale','rettifica',-100,'conteggio','Resp','m3');
  res := res || format('13. Rettifica da responsabile: giacenza %s (atteso 1900)', j->>'qty') || E'\n';
  update public.members set role = 'admin' where tenant_id = t1 and user_id = uc;
  get diagnostics rows = row_count;
  res := res || format('14. Responsabile si promuove: righe modificate %s (atteso 0)', rows) || E'\n';
  reset role;

  -- AMMINISTRATORE
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  begin insert into public.members (tenant_id, user_id, role, display_name) values (t1, ux, 'operatore', 'Intruso'); res := res || '15. Inserimento diretto di un membro: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '15. Inserimento diretto di un membro: rifiutato' || E'\n'; end;
  begin update public.members set display_name = 'Cambiato' where tenant_id = t1 and user_id = uo; res := res || '16. Cambio nome da utente: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '16. Cambio nome da utente: rifiutato' || E'\n'; end;
  update public.members set role = 'capoturno' where tenant_id = t1 and user_id = uo;
  get diagnostics rows = row_count;
  res := res || format('17. Admin cambia ruolo di un operatore: righe %s (atteso 1)', rows) || E'\n';
  update public.members set role = 'operatore' where tenant_id = t2 and user_id = ux;
  get diagnostics rows = row_count;
  res := res || format('18. Admin cambia ruolo in altro panificio: righe %s (atteso 0)', rows) || E'\n';
  begin update public.members set role = 'operatore' where tenant_id = t1 and user_id = ua; res := res || '19. Admin si toglie il ruolo senza altri admin: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '19. Admin unico non può declassarsi: rifiutato' || E'\n'; end;
  delete from public.members where tenant_id = t1 and user_id = uc;
  get diagnostics rows = row_count;
  res := res || format('20. Admin elimina un membro: righe %s (atteso 1)', rows) || E'\n';
  -- aggiramento anche da amministratore
  perform set_config('panificio.stock_rpc','on',true);
  update public.lab_items set data = jsonb_set(data,'{qty}','1') where tenant_id = t1 and id = 'sSale';
  reset role;
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id=t1 and id='sSale';
  res := res || format('21. Aggiramento da amministratore: giacenza %s (atteso 1900)', q) || E'\n';

  -- registri e movimenti restano immutabili
  set local role authenticated;
  res := res || format('22. Utente può modificare o cancellare movimenti e registri: %s (atteso false)', has_table_privilege('authenticated','public.stock_movements','delete') or has_table_privilege('authenticated','public.stock_movements','update') or has_table_privilege('authenticated','public.haccp_records','delete') or has_table_privilege('authenticated','public.haccp_records','update')) || E'\n';
  reset role;
  raise exception 'RISULTATO_TEST%', E'\n' || res;
end $$;
