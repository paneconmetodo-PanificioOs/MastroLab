# Database PanificioOS (Supabase)

Gli script in `migrations/` vanno eseguiti **in ordine** nel SQL Editor di Supabase quando crei un progetto nuovo.

| Script | Contenuto | Sul progetto «PanificioOs» |
|---|---|---|
| `0001_base.sql` | Laboratori, membri e ruoli, regole di sicurezza (pgcrypto nello schema `extensions`) | applicato |
| `0002_registri_haccp.sql` | Registri HACCP non modificabili, con impronte di controllo | applicato |
| `0003_configurazione_inviti.sql` | Impostazioni del laboratorio, inviti, ultimo amministratore | applicato |
| `0004_normative_e_rafforzamento.sql` | Elenco degli aggiornamenti normativi e funzioni rafforzate | applicato |
| `0005_dati_a_righe.sql` | Una riga per ricetta, lotto, articolo… | applicato |
| `0007_magazzino_a_movimenti.sql` | Registro dei movimenti, scarico produzione una sola volta per lotto, FEFO su più lotti | applicato il 30/11/2026 |
| `0008_ricette_capoturno.sql` | Ricette modificabili da amministratore e capoturno | applicato il 30/11/2026 |
| `0009_integrita.sql` | Un account = un laboratorio (vincolo), scarico solo su lotti esistenti, lotti scaduti esclusi, scarico di produzione non falsificabile, richieste ripetute senza errori, inviti da 64 bit | applicato il 01/12/2026 |
| `0010_impronta_v2_e_grammi.sql` | Impronta dei registri HACCP versione 2 (include data di ricezione e nome dell'account; i registri già esistenti restano validi in versione 1), controlli più severi sui dati in ingresso, scarico produzione per merce in kg o in g | applicato il 01/12/2026 (prima sul progetto di prova, poi sul principale) |
| `0011_protezioni_stock_e_privilegi.sql` | La giacenza e lo scarico di produzione si scrivono solo dalle funzioni (il «permesso» di transazione non basta più a chi è collegato come utente); tolti ai membri i permessi inutili sulle tabelle (svuotare, inserire direttamente un membro, scrivere su `app_state`); un amministratore cambia solo il ruolo; indice sulle rettifiche | applicato il 01/12/2026 (prima sul progetto di prova, poi sul principale) |

In `manuale/` c'è uno script **che non va applicato in automatico**:
- `0012_ritira_adjust_stock.sql`: elimina la vecchia funzione di compatibilità `adjust_stock`. Da eseguire a mano, solo quando tutti i dispositivi sono aggiornati e senza operazioni in coda; si ferma da solo se la funzione è stata usata nell'ultimo mese. **Non applicata** (nessun uso registrato sul progetto principale al 01/12/2026, ma la scelta resta tua).

Nota storica: il numero 0006 non è presente in `migrations/` di proposito: lo script manuale che chiudeva la scrittura sul vecchio documento unico (`app_state`) è stato superato dalla 0011, che toglie ai membri il permesso di scrittura su quella tabella.

In `tests/` ci sono verifiche ripetibili (`0009_verifiche.sql`, `0010_verifiche.sql`, `0011_verifiche.sql`) da eseguire nel SQL Editor: ognuna annulla tutto alla fine e mostra il risultato nel messaggio `RISULTATO_TEST` (nessun dato resta nel database). Una prova con DUE sessioni davvero simultanee non si può fare dal SQL Editor: la correttezza in concorrenza si basa su blocchi (advisory lock e `FOR UPDATE`) e indici univoci, controllati con le prove in sequenza.

Regole del progetto:
- Non usare mai la chiave `service_role` nell'app: nel codice c'è solo la chiave «publishable».
- Ogni nuova modifica al database è un nuovo file numerato: non riscrivere quelli vecchi (0001 è stato corretto una sola volta per lo schema di pgcrypto, senza effetto sul progetto esistente).
- Prima di una migrazione confronta lo schema reale con gli script; dopo, prova l'isolamento tra due laboratori.
- Una sola persona (o una sola chat) alla volta applica le migrazioni al progetto: lo schema reale deve restare uguale agli script del repository.
- Gli aggiornamenti normativi si inseriscono dal Table Editor, nella tabella `regulatory_updates`: solo link a fonti ufficiali.
