# Backup e ripristino

Cosa va salvato e come si riparte se qualcosa va storto. **Prima del primo cliente vero** esegui almeno una volta la «Prova di ripristino» qui sotto: finché non è fatta, non contare sul ripristino.

## Cosa contiene il sistema
| Cosa | Dove sta | Come si salva |
|---|---|---|
| Dati dei clienti (ricette, lotti, magazzino, registri HACCP, movimenti, membri) | Database Supabase | Backup di Supabase (piano Pro) + esportazione dall'app |
| Codice dell'app e delle migrazioni | GitHub (`paneconmetodo-PanificioOs/PanificioOs`) | Il repository stesso; tieni anche una copia dello ZIP di ogni versione |
| Chiavi e impostazioni di accesso (URL di ritorno, mittente email) | Dashboard Supabase | Annotale in un file privato (mai la chiave `service_role` nel repository) |
| Utenti e password | Supabase Authentication | Fanno parte del backup del database (schema `auth`) |

## Backup
1. **Piano Pro di Supabase** (già nei passaggi a tuo carico): conserva i backup giornalieri automatici. Il piano gratuito **non** fa backup.
2. **Esportazione dall'app** (Impostazioni → «Esporta e verifica» → «Dati del laboratorio (JSON)»): scarica un file con ricette, lotti, magazzino, registri HACCP completi (originali e rettifiche, con impronte), movimenti e membri. Fallo **ogni settimana** e **prima di ogni aggiornamento del database**; conserva il file fuori dal computer di lavoro (disco esterno o cloud privato). Nella stessa scheda «Verifica integrità dei registri HACCP» controlla la catena delle impronte. Il file serve per consultare e per ricostruire a mano i dati, non per un ripristino automatico.
3. **Prima di ogni migrazione** (file numerati in `supabase/migrations/`): esporta i dati, annota i conteggi (righe di `lab_items`, `stock_movements`, `haccp_records`) e prova la migrazione sul progetto di prova.
4. Conserva lo ZIP di ogni versione pubblicata e l'elenco delle migrazioni applicate (`supabase/README.md`).

## Ripristino del database (Supabase)
1. Dashboard → Database → Backups → scegli il giorno → «Restore». Il ripristino riporta il progetto a quel momento: **i dati inseriti dopo vanno persi**, quindi avvisa i clienti e scegli il backup più recente utile. In alternativa, ripristina in un **progetto nuovo** e verifica prima di sostituire quello in uso.
2. Se il backup è un file `pg_dump`: ripristinalo in un progetto vuoto con `pg_restore` (o `psql`) usando la stringa di connessione diretta del nuovo progetto; non rieseguire le migrazioni sopra dati ripristinati.
3. Se invece parti da un progetto **vuoto** senza backup: esegui in ordine le migrazioni di `supabase/migrations/` (0001 → 0011). I dati si perdono: i registri HACCP **non si possono ricreare** dall'esportazione dell'app (le impronte dipendono dall'ordine e dalla data di ricezione originali); l'esportazione resta come documento consultabile.
4. Ricollega l'app: in `frontend/.env` (e nelle variabili della pubblicazione) l'indirizzo del progetto e la chiave **publishable**. In Supabase → Authentication → URL Configuration: Site URL `https://paneconmetodo-panificioos.github.io/PanificioOs/`.

## Controlli dopo il ripristino
Esegui nel SQL Editor `supabase/tests/verifiche_dopo_ripristino.sql` (non modifica nulla; il risultato compare nel messaggio `RISULTATO_TEST`):
- per ogni panificio la catena dei registri HACCP deve risultare **VALIDA**;
- per ogni articolo la giacenza deve coincidere con la somma dei movimenti.

Poi, nell'app: accedi con un amministratore, apri Registri e Magazzino, controlla l'ultimo registro e l'ultima giacenza rispetto all'ultima esportazione, e crea una registrazione di prova (da rettificare subito, con motivo «prova»). Se qualcosa non torna, **non** correggere a mano nel database: fermati e conserva il ripristino com'è.

## Prova di ripristino (da fare una volta, prima dei clienti)
1. Crea un progetto Supabase di prova e importa il backup più recente (o un `pg_dump`) del progetto principale.
2. Esegui `verifiche_dopo_ripristino.sql`: esito atteso «tutto coerente».
3. Accedi all'app puntata al progetto di prova con un account reale e controlla registri, magazzino e membri.
4. Annota data, durata e chi l'ha eseguita in questo file.

Stato: **non ancora eseguita** (dall'ambiente di sviluppo non si possono creare progetti, scaricare backup né provare un ripristino reale). Sul progetto principale, il 01/12/2026, i controlli di coerenza qui sopra danno esito valido: 2 panifici, catene registri valide (5 e 3 registrazioni), giacenze uguali alla somma dei movimenti per tutti gli articoli.

## Se si perde un telefono o un account
- Telefono perso: i dati sono nel database, non nel telefono. Le operazioni non ancora sincronizzate su quel telefono (coda offline) si perdono: per questo l'app mostra «dati non salvati».
- Amministratore che non riesce ad accedere: `docs/recupero-password.md`.
