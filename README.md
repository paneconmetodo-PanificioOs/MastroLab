# MastroLab

**Gestionale per laboratori alimentari**

*Il tuo laboratorio. Tutto sotto controllo.*

Un'unica piattaforma per ricette, produzione, magazzino, tracciabilità e sicurezza alimentare.

Strumento per registrare e organizzare il lavoro di un laboratorio di panificazione, pasticceria o gastronomia: ricette, produzione, magazzino con lotti, controlli di temperatura, passaggio consegne, archivio per l'ASL.

**Non è una consulenza né un piano HACCP.** Registra e organizza ciò che il laboratorio decide con il proprio consulente. Le soglie le imposta il cliente; gli aggiornamenti normativi sono solo collegamenti a fonti ufficiali.

## Come è fatto
- `frontend/`: app Expo / React Native (web, Android, iOS). Nessun server da gestire.
- `supabase/`: database, accessi e regole di sicurezza (vedi `supabase/README.md`).
- `docs/`: guide e appunti sul prodotto.
- `.github/workflows/deploy.yml`: pubblicazione automatica su GitHub Pages.

## Provarlo sul tuo computer
1. Installa Node.js e Yarn.
2. Nella cartella `frontend`: copia `.env.example` in `.env`.
3. `yarn install`, poi `yarn web`.

## Pubblicazione
Ogni modifica caricata su `main` ricostruisce il sito. In GitHub: Settings → Pages → Source: «GitHub Actions».

## Sicurezza
- Un laboratorio vede solo i propri dati; i permessi sono nel database, non solo nei pulsanti.
- I registri HACCP non si modificano né si cancellano: si rettificano, e l'originale resta.
- Nell'app c'è solo la chiave «publishable» di Supabase. La chiave `service_role` non va mai inserita.

## Controlli prima di consegnare una modifica
Nella cartella `frontend`: `node tests/run.cjs` (prove di logica: devono passare tutte) e `npx tsc --noEmit`.
La pubblicazione esegue le prove di logica e si ferma se una fallisce; il controllo dei tipi viene eseguito e segnalato ma non blocca.
Prima di una nuova versione per i clienti: `docs/backup-e-ripristino.md`.
