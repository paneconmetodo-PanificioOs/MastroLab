-- Verifica delle correzioni della migrazione 0009. Si esegue nel SQL Editor: tutto viene annullato alla fine
-- e il risultato compare nel messaggio "RISULTATO_TEST". Non lascia dati nel database.
do $$
declare
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  t1 uuid; t2 uuid; n int; q numeric; res text := ''; j jsonb; code text;
begin
  insert into auth.users (id, email) values (u1,'p1@test.invalid'),(u2,'p2@test.invalid'),(u3,'p3@test.invalid');
  insert into public.tenants (name) values ('Prova Uno') returning id into t1;
  insert into public.tenants (name) values ('Prova Due') returning id into t2;
  insert into public.members (tenant_id, user_id, role, display_name) values (t1,u1,'admin','Admin'),(t1,u2,'operatore','Oper'),(t2,u3,'admin','Altro');
  insert into public.lab_items (tenant_id, kind, id, data) values
    (t1,'stock','sA','{"id":"sA","name":"Farina","unit":"kg","qty":10,"lot":"LA","expiry":"01/01/2025","operator":"Mario"}'),
    (t1,'stock','sB','{"id":"sB","name":"Farina","unit":"kg","qty":20,"lot":"LB","expiry":"01/01/2030","operator":"Mario"}'),
    (t1,'stock','sS','{"id":"sS","name":"Scaduta","unit":"kg","qty":5,"lot":"LS","expiry":"01/01/2025","operator":"Mario"}'),
    (t1,'batch','b1','{"id":"b1"}'),(t1,'batch','b2','{"id":"b2"}'),(t1,'batch','b4','{"id":"b4"}'),(t2,'batch','bx','{"id":"bx"}');

  begin insert into public.members (tenant_id, user_id, role, display_name) values (t2,u2,'operatore','Oper');
    res := res || '1. Secondo laboratorio per lo stesso account: CONSENTITO (ERRORE)' || E'\n';
  exception when unique_violation then res := res || '1. Secondo laboratorio per lo stesso account: bloccato dal vincolo (23505)' || E'\n'; end;

  insert into public.invites (code, tenant_id, role, created_by) values ('PROVAINVITO000001', t2, 'operatore', u3);
  perform set_config('request.jwt.claims', json_build_object('sub',u2,'role','authenticated')::text, true);
  set local role authenticated;
  begin perform public.accept_invite('PROVAINVITO000001','Oper'); res := res || '2. Invito di un altro laboratorio da un account già membro: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '2. Invito di un altro laboratorio da un account già membro: bloccato («' || sqlerrm || '»)' || E'\n'; end;
  begin perform public.create_tenant('Altro','Oper'); res := res || '3. Nuovo laboratorio da un account già membro: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '3. Nuovo laboratorio da un account già membro: bloccato' || E'\n'; end;

  begin perform public.consume_for_batch('inesistente','[{"ingredient":"Farina","product":"Farina","kg":1}]'::jsonb,'Oper'); res := res || '4. Scarico su un lotto inesistente: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '4. Scarico su un lotto inesistente: bloccato' || E'\n'; end;
  begin perform public.consume_for_batch('bx','[{"ingredient":"Farina","product":"Farina","kg":1}]'::jsonb,'Oper'); res := res || '5. Scarico su un lotto di un altro laboratorio: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '5. Scarico su un lotto di un altro laboratorio: bloccato' || E'\n'; end;
  select count(*) into n from public.stock_movements where kind = 'produzione';
  res := res || format('   Movimenti di produzione creati dai tentativi respinti: %s (atteso 0)', n) || E'\n';

  j := public.consume_for_batch('b1','[{"ingredient":"Farina","product":"Farina","kg":10}]'::jsonb,'Oper');
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id = t1 and id = 'sA';
  res := res || format('6. 10 kg con un lotto scaduto (10 kg) e uno valido (20 kg): lotto scaduto resta %s, ', q);
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id = t1 and id = 'sB';
  res := res || format('lotto valido resta %s (atteso 10 e 10)', q) || E'\n';
  j := public.consume_for_batch('b2','[{"ingredient":"Scaduta","product":"Scaduta","kg":5}]'::jsonb,'Oper');
  res := res || format('7. Solo lotti scaduti: mancano %s kg, di cui %s kg in lotti scaduti (atteso 5 e 5)', j->'missing'->0->>'kg', j->'missing'->0->>'expired_kg') || E'\n';

  insert into public.lab_items (tenant_id, kind, id, data) values (t1,'batch','b3','{"id":"b3","flourUsage":[{"kg":99}]}');
  select count(*) into n from public.lab_items where tenant_id = t1 and id = 'b3' and data ? 'flourUsage';
  res := res || format('8. Nuovo lotto con scarico già scritto dal client: righe con scarico %s (atteso 0, tolto)', n) || E'\n';
  update public.lab_items set data = '{"id":"b4","flourUsage":[{"kg":99}]}' where tenant_id = t1 and id = 'b4';
  select count(*) into n from public.lab_items where tenant_id = t1 and id = 'b4' and data ? 'flourUsage';
  res := res || format('9. Scarico aggiunto a un lotto che non lo aveva: righe con scarico %s (atteso 0)', n) || E'\n';
  update public.lab_items set data = '{"id":"b1","flourUsage":[]}' where tenant_id = t1 and id = 'b1';
  select jsonb_array_length(data->'flourUsage') into n from public.lab_items where tenant_id = t1 and id = 'b1';
  res := res || format('10. Scarico sovrascritto su un lotto che lo aveva: righe %s (atteso 1, protetto)', n) || E'\n';
  begin update public.lab_items set kind = 'note' where tenant_id = t1 and id = 'sA'; res := res || '11. Cambio del tipo di un articolo: CONSENTITO (ERRORE)' || E'\n';
  exception when others then res := res || '11. Cambio del tipo di un articolo: bloccato' || E'\n'; end;

  j := public.record_stock_movement('sB','scarico',-1,'prova','Oper','dup1');
  j := public.record_stock_movement('sB','scarico',-1,'prova','Oper','dup1');
  select (data->>'qty')::numeric into q from public.lab_items where tenant_id = t1 and id = 'sB';
  res := res || format('12. Stesso scarico inviato due volte: giacenza %s, duplicato=%s (atteso 9, true)', q, j->>'duplicate') || E'\n';
  begin perform public.record_stock_movement('sB','carico','NaN'::numeric,null,'Oper','n1'); res := res || '13. Quantità NaN: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '13. Quantità NaN: rifiutata' || E'\n'; end;
  begin perform public.record_stock_movement('sB','carico',2000000,null,'Oper','n2'); res := res || '14. Quantità enorme: CONSENTITA (ERRORE)' || E'\n';
  exception when others then res := res || '14. Quantità enorme: rifiutata' || E'\n'; end;

  perform set_config('request.jwt.claims', json_build_object('sub',u3,'role','authenticated')::text, true);
  code := public.create_invite('operatore');
  res := res || format('15. Codice di invito: %s caratteri (atteso 16)', char_length(code)) || E'\n';
  reset role;
  raise exception E'RISULTATO_TEST (tutto annullato)\n%', res;
end $$;
