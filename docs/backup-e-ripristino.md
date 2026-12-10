# Backup e ripristino

Cosa va salvato e come si riparte se qualcosa va storto. **Prima del primo cliente vero** esegui almeno una volta la «Prova di ripristino» qui sotto: finché non è fatta, non contare sul ripristino.

## Cosa contiene il sistema
| Cosa | Dove sta | Come si salva |
|---|---|---|
| Dati dei clienti (ricette, lotti, magazzino, registri HACCP, movimenti, membri) | Database Supabase | Backup di Supabase (piano Pro) + esportazione dall'app |
| Codice dell'app e delle migrazioni | GitHub (`paneconmetodo-PanificioOs/MastroLab`) | Il repository stesso; tieni anche una copia dello ZIP di ogni versione |
| Chiavi e impostazioni di accesso (URL di ritorno, mittente email) | Dashboard Supabase | Annotale in un file privato (mai la chiave `service_role` nel repository) |
| Utenti e password | Supabase Authentication | Fanno parte del backup del database (schema `auth`) |

## Backup automatico (piano gratuito)
> **Aggiornamento 10/12/2026:** la copia notturna su GitHub è **disattivata** e i file già salvati sono stati **cancellati**: il repository era pubblico e gli «Artifacts» erano scaricabili da qualsiasi utente GitHub. Il nuovo backup sarà quello del piano Pro di Supabase più una copia cifrata con chiave pubblica in un repository **privato** (chiave privata solo presso il titolare, in due copie offline). Fino ad allora **non esiste un backup esterno**. Il testo sotto descrive il vecchio meccanismo.

Finché si resta sul piano gratuito, una procedura di GitHub (`.github/workflows/backup.yml`) copiava **ogni notte** l'intero database (schemi `public` e `auth`: dati dei clienti e utenti), cifra il file con AES-256 e lo conserva per **30 giorni** tra gli «Artifacts» del lavoro. Il repository è pubblico: per questo il file viene cifrato **prima** di essere salvato, e senza la frase segreta non si apre. Non sono salvate le sessioni di accesso attive.

**Attivazione (una volta sola):**
1. Supabase → pulsante «Connect» → scheda «Session pooler» (non «Direct connection»: i server di GitHub usano IPv4) → copia la stringa e sostituisci `[YOUR-PASSWORD]` con la password del database (Project Settings → Database → Reset database password, se non la ricordi).
2. GitHub → repository → Settings → Secrets and variables → Actions → «New repository secret»: crea `SUPABASE_DB_URL` (la stringa) e `BACKUP_PASSPHRASE` (frase di almeno 16 caratteri: **conservala anche fuori da GitHub**, senza di lei le copie sono illeggibili).
3. Actions → «Backup del database (cifrato)» → «Run workflow» e controlla che finisca in verde.

**Come si recupera una copia:** Actions → apri l'esecuzione → in fondo «Artifacts» → scarica `backup-mastrolab` (ZIP con un file `.dump.gpg`), poi:
```
gpg --output mastrolab.dump --decrypt mastrolab_AAAA-MM-GG_HHMM.dump.gpg
pg_restore --list mastrolab.dump          # controllo di lettura
```
Il ripristino in un progetto vuoto segue le regole della sezione «Ripristino del database» (punto 2) e «Cosa è stato provato». Se una notte il lavoro fallisce, GitHub invia un'email a chi ha modificato per ultimo la pianificazione: non ignorarla.

**Esito della prima esecuzione (01/12/2026):** completata con successo; copia con 30 tabelle di dati (schemi `public` e `auth`), circa 170 KB, cifrata in circa 40 KB. La decifratura e il ripristino da questo file non sono ancora stati provati.

**Limiti:** una copia al giorno (si può perdere fino a un giorno di dati, contro il ripristino puntuale del piano Pro); GitHub sospende le pianificazioni di un repository dopo 60 giorni senza attività (riattivale da Actions); la prova di ripristino da questi file va fatta una volta, come per i backup di Supabase.

## Backup
1. **Piano Pro di Supabase** (già nei passaggi a tuo carico): conserva i backup giornalieri automatici. Il piano gratuito **non** fa backup: finché lo si usa, vale il backup automatico qui sopra.
2. **Esportazione dall'app** (Impostazioni → «Esporta e verifica» → «Dati del laboratorio (JSON)»): scarica un file con ricette, lotti, magazzino, registri HACCP completi (originali e rettifiche, con impronte), movimenti e membri. Fallo **ogni settimana** e **prima di ogni aggiornamento del database**; conserva il file fuori dal computer di lavoro (disco esterno o cloud privato). Nella stessa scheda «Verifica integrità dei registri HACCP» controlla la catena delle impronte. Il file serve per consultare e per ricostruire a mano i dati, non per un ripristino automatico.
3. **Prima di ogni migrazione** (file numerati in `supabase/migrations/`): esporta i dati, annota i conteggi (righe di `lab_items`, `stock_movements`, `haccp_records`) e prova la migrazione sul progetto di prova.
4. Conserva lo ZIP di ogni versione pubblicata e l'elenco delle migrazioni applicate (`supabase/README.md`).

## Ripristino del database (Supabase)
1. Dashboard → Database → Backups → scegli il giorno → «Restore». Il ripristino riporta il progetto a quel momento: **i dati inseriti dopo vanno persi**, quindi avvisa i clienti e scegli il backup più recente utile. In alternativa, ripristina in un **progetto nuovo** e verifica prima di sostituire quello in uso.
2. Se il backup è un file `pg_dump`: ripristinalo in un progetto vuoto con `pg_restore` (o `psql`) usando la stringa di connessione diretta del nuovo progetto; non rieseguire le migrazioni sopra dati ripristinati.
3. Se invece parti da un progetto **vuoto** senza backup: esegui in ordine le migrazioni di `supabase/migrations/` (0001 → 0011). I dati si perdono: i registri HACCP **non si possono ricreare** dall'esportazione dell'app (le impronte dipendono dall'ordine e dalla data di ricezione originali); l'esportazione resta come documento consultabile.
4. Ricollega l'app: in `frontend/.env` (e nelle variabili della pubblicazione) l'indirizzo del progetto e la chiave **publishable**. In Supabase → Authentication → URL Configuration: Site URL `https://paneconmetodo-panificioos.github.io/MastroLab/`.

## Controlli dopo il ripristino
Esegui nel SQL Editor `supabase/tests/verifiche_dopo_ripristino.sql` (non modifica nulla; il risultato compare nel messaggio `RISULTATO_TEST`):
- per ogni laboratorio la catena dei registri HACCP deve risultare **VALIDA**;
- per ogni articolo la giacenza deve coincidere con la somma dei movimenti.

Poi, nell'app: accedi con un amministratore, apri Registri e Magazzino, controlla l'ultimo registro e l'ultima giacenza rispetto all'ultima esportazione, e crea una registrazione di prova (da rettificare subito, con motivo «prova»). Se qualcosa non torna, **non** correggere a mano nel database: fermati e conserva il ripristino com'è.

## Prova di ripristino (da fare una volta, prima dei clienti)
1. Crea un progetto Supabase di prova e importa il backup più recente (o un `pg_dump`) del progetto principale.
2. Esegui `verifiche_dopo_ripristino.sql`: esito atteso «tutto coerente».
3. Accedi all'app puntata al progetto di prova con un account reale e controlla registri, magazzino e membri.
4. Annota data, durata e chi l'ha eseguita in questo file.

Stato: **eseguita in forma logica il 01/12/2026**; la prova con un backup vero di Supabase **non è ancora stata fatta** (serve il piano Pro e il pulsante «Restore» nel pannello: non si può fare dall'ambiente di sviluppo).

Cosa è stato provato il 01/12/2026: il laboratorio «Panificio Roberta» (6 registri HACCP, 3 movimenti di magazzino, 7 elementi) è stato copiato dal progetto principale al progetto pilota (vuoto, stesso schema) con inserimenti SQL, poi confrontato tabella per tabella con un'impronta md5: **tutte e 5 le tabelle identiche**; `verifiche_dopo_ripristino.sql` ha dato «catena registri VALIDA (6 registrazioni controllate)» e «tutto coerente»; i trigger risultavano tutti attivi. Questo dimostra che i registri HACCP, con le loro impronte, **si possono ripristinare senza perdere la validità della catena**, a patto di rispettare queste regole:
- ripristina con `set session_replication_role = replica;` (come `pg_restore --disable-triggers`), altrimenti i trigger rigenerano movimenti iniziali, date e posizioni; poi riportalo a `origin`;
- `lab_items.pos` è una colonna a numerazione automatica: inserisci con `insert into public.lab_items overriding system value ...` e poi `select setval(pg_get_serial_sequence('public.lab_items','pos'), (select max(pos) from public.lab_items));`;
- gli utenti (`auth.users`) vanno ripristinati prima o insieme: senza di loro i `members` restano orfani e nessuno può entrare;
- dopo ogni copia confronta le impronte md5 tabella per tabella (un solo carattere diverso, per esempio una data trascritta male, cambia l'impronta).

## Se si perde un telefono o un account
- Telefono perso: i dati sono nel database, non nel telefono. Le operazioni non ancora sincronizzate su quel telefono (coda offline) si perdono: per questo l'app mostra «dati non salvati».
- Amministratore che non riesce ad accedere: `docs/recupero-password.md`.
