# Documenti legali: bozze da far rivedere

Queste sono **bozze di lavoro**, scritte sul funzionamento reale di MastroLab 1.0. **Non sono consulenza legale** e non vanno pubblicate né fatte firmare prima della revisione di un avvocato o di un DPO.

| File | A cosa serve |
|---|---|
| `condizioni-d-uso.md` | Contratto di servizio tra il fornitore e il laboratorio cliente |
| `informativa-privacy.md` | Informativa agli utenti sull'uso dei dati personali (art. 13 GDPR) |
| `accordo-trattamento-dati.md` | Accordo di nomina a responsabile del trattamento (art. 28 GDPR): il laboratorio è titolare, il fornitore è responsabile |

## Da decidere prima della revisione
1. **Chi è il fornitore** (nome, forma giuridica, sede, P. IVA, PEC): tu, Pane con Metodo o una società. Le bozze usano il segnaposto `[FORNITORE]`.
2. **Foro competente e legge applicabile** (di norma Italia).
3. **Contatto per la privacy** e se serve un DPO (per un fornitore di queste dimensioni di norma no, ma lo valuta il professionista).
4. **Cancellazione dei dati HACCP.** I registri HACCP sono immutabili per progetto (garantiscono l'attendibilità davanti a un'ispezione). Alla chiusura del contratto il cliente riceve l'esportazione completa e il tenant viene eliminato dal fornitore con un'operazione di manutenzione dedicata, non dall'app. Le bozze descrivono questo comportamento: l'avvocato deve confermare che sia coerente con il diritto alla cancellazione e con gli obblighi di conservazione del cliente.
5. **Trasferimenti fuori UE.** I dati risiedono a Francoforte (Supabase, regione eu-central-1). Il backup cifrato è su GitHub (Stati Uniti): i file sono cifrati con una chiave che non è presso GitHub. Da far valutare (clausole contrattuali standard, valutazione d'impatto).
6. **Limite di responsabilità** e assicurazione (es. RC professionale): tema commerciale da concordare.
7. **Marchi**: finché non sono registrati, nelle bozze si usa solo «MastroLab» e «un prodotto di @paneconmetodo», senza ®.

## Fatti verificati sul prodotto (base delle bozze)
- Dati trattati: email e nome dell'account, ruoli, nomi degli operatori inseriti dal laboratorio, ricette, scorte, lotti, registrazioni HACCP (temperature, controlli, note con firma dell'operatore), registro di tracciabilità.
- Nessun dato sanitario dei clienti finali, nessun pagamento dentro l'app, nessun strumento di analisi o pubblicità, nessun cookie di terze parti. Il browser conserva localmente la sessione di accesso e le preferenze (archiviazione locale e, sui telefoni, archivio protetto).
- Ogni laboratorio vede solo i propri dati (separazione per laboratorio a livello di database).
- Hosting dei dati: Supabase (database e autenticazione), regione UE (Francoforte). Hosting dell'app: GitHub Pages. Backup notturno cifrato: GitHub Actions, conservato 30 giorni.
- Nessuna cancellazione automatica dei dati.
