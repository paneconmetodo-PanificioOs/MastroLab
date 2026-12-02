> **Documento storico della versione RC2 (1 dicembre 2026).** I numeri e le istruzioni qui sotto valgono per quella consegna: il codice attuale ha 12 gruppi di prove (186 verifiche) e include `package.json`, `app.json` e le risorse. Lo stato aggiornato è in `docs/conformita-normativa.md`.

# MastroLab 1.0.0-rc.2 (candidata alla prima versione stabile)

**Non è ancora la 1.0.0.** Non applicare il tag `v1.0.0`: usa `rc2` come pre-release dopo il collaudo qui sotto.

## Cosa cambia rispetto alla rc.1
Correzioni (sigle del rapporto di revisione):
- **A1 – Riferimenti che sopravvivono all'interruzione** (`utils/pending-ref.ts`): azione correttiva, rettifica e movimenti di magazzino riusano lo stesso riferimento finché il server non risponde, anche chiudendo e riaprendo l'app. Una risposta persa non crea più due registrazioni.
- **A2 – Giacenza e scarico di produzione**: non si possono più scrivere dall'utente nemmeno impostando a mano il «permesso» interno (migrazione 0011).
- **A3 – PDF e foglio del giorno**: i controlli rettificati mostrano «Rettificato (era …): motivo» (colonna «Rettifica», sia nel PDF web sia in quello per telefono).
- **B4/B5** – tolti ai membri i permessi inutili sulle tabelle (compresa la possibilità di svuotare `members`/`app_state`); i membri non si inseriscono più direttamente (solo inviti e creazione del panificio); l'amministratore può cambiare solo il ruolo (migrazione 0011).
- **B9** – il riferimento di un movimento cambia se cambi importo, causale o tipo (prima si riusava).
- **B11/B12/B13** – eliminato `utils/upload.ts` (non usato), aggiornato `README.md`, «Responsabile» al posto di «Capoturno» in demo e segnaposto.
- **Altro**: ordinamento con colonna unica nella lettura a pagine e nell'esportazione; l'esportazione ora comprende `hash_version`, `account_user_id` e `user_id` dei membri (serve a verificare la catena fuori dal database).
- **B6** – lo script manuale per ritirare `adjust_stock` è `0012_ritira_adjust_stock.sql` e si ferma da solo se la funzione è stata usata nell'ultimo mese. **Non applicato.** Lo script manuale 0006 è superato dalla 0011 e rimosso.
- Nuovo `docs/backup-e-ripristino.md` e `supabase/tests/verifiche_dopo_ripristino.sql`.

## Da fare nel repository (file da togliere)
Nella cartella del repository:
```
del frontend\src\utils\upload.ts
del supabase\manuale\0006_chiudi_app_state.sql
del supabase\manuale\0011_ritira_adjust_stock.sql
```
Poi decomprimi lo ZIP sopra la cartella (sovrascrivendo) e carica su GitHub. Questo ZIP **non** contiene `package.json`, `yarn.lock`, `app.json`, `.env`, `assets`.

## Migrazioni database
- **0011** (nuova): già applicata il 01/12/2026 al progetto di prova e al principale. Su un progetto nuovo si esegue in ordine dopo la 0010.
- Nessun dato è stato modificato: prima e dopo la 0011 il principale ha le stesse impronte dei registri, delle giacenze e dei movimenti.

## Risultati delle prove
- Prove di logica: **93 superati, 0 falliti** (9 gruppi; 8 nuove: riferimenti persistenti e rettifiche nei fogli).
- Verifica database `supabase/tests/0011_verifiche.sql`: 23 controlli, tutti con l'esito atteso, **sul progetto di prova e sul principale** (operatore, responsabile, amministratore, tentativo di aggiramento con `set_config`, altro panificio, ultimo amministratore). Verificati anche: registro HACCP con catena valida, creazione panificio e invito accettato.
- Sul principale: catene registri valide (2 panifici: 5 e 3 registrazioni); giacenza = somma dei movimenti per tutti gli articoli.

## Non verificato (non possibile dall'ambiente di sviluppo)
- Build web e prova a schermo, PDF generati, uso su telefono/tablet reali.
- Due persone che lavorano davvero insieme; interruzione reale della connessione.
- Backup reale e ripristino su progetto vuoto: **procedura scritta, prova non eseguita** (serve il piano Pro e un progetto di prova).
- Controllo dei tipi completo (`tsc`) con le librerie vere: fatto solo con un controllo semplificato, senza errori nei file nuovi o modificati; la pubblicazione lo esegue.

## Problemi ancora aperti
- Dati di prova nel principale (4 lotti con scarico ma senza movimenti, uno per laboratorio «non collegato»): **non cancellati**. Da decidere solo dopo aver stabilito quali record sono solo dimostrativi.
- Identificativi della vecchia piattaforma in `app.json` (B10), nessun manifest/service worker per l'installazione come app (B2): da fare prima dei clienti, non toccano i dati.
- Collaudo manuale unico rimandato: blocchi G/H/I, giornata dimostrativa, persona esterna, due persone insieme, caduta di connessione.

## Distribuzione
1. Applica lo ZIP e carica su `main`: la pubblicazione esegue le prove di logica e si ferma se falliscono.
2. Collaudo unico (vedi sopra) sul sito pubblicato.
3. Solo a collaudo superato: backup (`docs/backup-e-ripristino.md`), prova di ripristino, poi tag `v1.0.0`.
