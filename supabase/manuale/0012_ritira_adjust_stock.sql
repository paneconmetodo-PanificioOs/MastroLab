-- SOLO MANUALE · NON APPLICATA. Ritira la vecchia funzione adjust_stock (compatibilità con le versioni precedenti dell'app).
-- Non sta in migrations/ perché la Supabase CLI applicherebbe da sola ogni file numerato di quella cartella.
--
-- Prima di eseguirla:
--   1) tutti i telefoni e i PC usano la versione con il magazzino a movimenti (blocco C o successivi);
--   2) nessun dispositivo ha operazioni «Variazione di giacenza» ancora in coda offline
--      (Impostazioni → sincronizzazione: coda vuota);
--   3) il controllo qui sotto non trova usi recenti: si ferma da solo con un errore se nell'ultimo mese
--      qualcuno ha ancora usato la vecchia funzione.
-- Dopo questo passaggio una versione molto vecchia dell'app non potrà più registrare variazioni di giacenza.
do $$
declare n int; ultimo timestamptz;
begin
  select count(*), max(created_at) into n, ultimo
  from public.stock_movements
  where reason like 'Variazione da versione precedente%' and created_at > now() - interval '30 days';
  if n > 0 then
    raise exception 'adjust_stock è stata usata % volta/e negli ultimi 30 giorni (ultima: %). Non ritirarla ancora.', n, ultimo;
  end if;
end $$;
revoke execute on function public.adjust_stock(text, numeric) from authenticated;
drop function if exists public.adjust_stock(text, numeric);
