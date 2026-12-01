# Recupero password: cosa configurare e come provarlo

Il codice è pronto, ma funziona solo se Supabase conosce gli indirizzi a cui rimandare l'utente.

## Configurazione (Supabase → Authentication → URL Configuration)
- **Site URL:** `https://paneconmetodo-panificioos.github.io/PanificioOs/` (poi il tuo dominio, quando lo avrai).
- **Redirect URLs:** aggiungi anche `https://paneconmetodo-panificioos.github.io/PanificioOs/` e, per le prove sul tuo PC, `http://localhost:8081`.
- Per i clienti veri imposta anche un mittente email tuo (Authentication → SMTP): il mittente predefinito è pensato per le prove.

## Prova completa (la fai tu, serve un'email vera)
1. Nella schermata di accesso premi «Password dimenticata?», scrivi la tua email, «Invia il link».
2. Apri il messaggio e premi il link: si apre l'app con «Scegli una nuova password».
3. Inserisci due volte la password (almeno 8 caratteri) e salva: entri nel laboratorio.
4. Esci e rientra con la nuova password.

Se il link porta a una pagina senza la schermata della nuova password, controlla che l'indirizzo sia tra i Redirect URLs.
