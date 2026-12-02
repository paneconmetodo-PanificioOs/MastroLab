# MastroLab · Registri e conformità normativa (aggiornato al 02/12/2026)

Documento di lavoro per te e per il consulente HACCP dei tuoi clienti. Non è un parere legale.

## Cosa risulta dalle fonti consultate
- **Autocontrollo HACCP (art. 5 Reg. CE 852/2004):** procedure permanenti basate sui principi HACCP; documenti e registrazioni proporzionati a natura e dimensione dell'impresa; registrazioni conservate "per un periodo adeguato".
- **Rintracciabilità (art. 18 Reg. CE 178/2002):** l'operatore deve poter ricostruire da chi ha ricevuto e a chi ha ceduto gli alimenti.
- **Cultura della sicurezza alimentare e gestione allergeni (Reg. UE 2021/382, in vigore dal 24/03/2021):** l'operatore deve istituire e mantenere una cultura della sicurezza alimentare e saperne fornire prove.
- **Allergeni negli alimenti non preimballati (art. 44 Reg. UE 1169/2011; D.Lgs. 231/2017, in vigore dal 9/05/2018):** l'informazione sui 14 allergeni dell'Allegato II va resa per iscritto (menù, registro, cartello o sistema digitale facilmente accessibile), non solo a richiesta.

## Cosa NON ho trovato (da confermare con consulente/ASL del cliente)
- Un **termine di conservazione unico nazionale** dei registri HACCP: il regolamento parla solo di "periodo adeguato". Alcune regioni/ASL danno indicazioni proprie. Per questo l'app **non cancella mai nulla in automatico**.
- Le **soglie di temperatura**: dipendono dal piano di autocontrollo e dai manuali di settore del singolo cliente, non sono fissate dall'app.
- Il **valore probatorio** dei registri digitali davanti a un'ispezione: l'app lo rende solido (vedi sotto), ma la valutazione spetta all'ASL.

## Cosa fa l'app (fase 2)
| Requisito | Come lo copre |
|---|---|
| Registrazioni attendibili | Registro non modificabile né cancellabile (nemmeno da te): un errore si corregge con una rettifica che rimanda al record originale |
| Chi e quando | Account verificato dal server + nome operatore dichiarato; orario del dispositivo e orario di ricezione del server, entrambi salvati |
| Prova di non manomissione | Ogni record è collegato al precedente con un'impronta; la funzione `verify_haccp_chain()` segnala qualsiasi alterazione |
| Funzionamento offline | Le registrazioni fatte senza rete restano in coda sul dispositivo e partono al ritorno della connessione |
| Separazione tra clienti | Ogni laboratorio vede solo i propri registri |

## Cosa c'è già e cosa manca (02/12/2026)
- **Già attivo:** controlli di temperatura con azioni correttive e rettifiche; magazzino con lotto fornitore, scadenza, fornitore e DDT; scarico FEFO dei lotti negli impasti e nei rinfreschi del lievito madre (rintracciabilità un passo indietro e dentro il laboratorio); scheda allergeni per ricetta; foglio di lavoro in PDF con merci ricevute e lotti usati; **richiami**: dal lotto di una materia prima si trovano impasti e rinfreschi coinvolti, il richiamo (ritiro e/o richiamo ai consumatori) si registra con apertura, comunicazione all'ASL e chiusura, e si prepara un testo generico per l'ASL (non è il modulo ufficiale, va controllato).
- **Non ancora attivo, anche se la tabella dei registri lo prevede:** ricevimento merci come registrazione HACCP autonoma (oggi il ricevimento si ricostruisce dal carico di magazzino), sanificazione, formazione del personale, verifica periodica. Il server controlla in modo specifico solo temperature e non conformità: i controlli sugli altri tipi vanno aggiunti insieme ai relativi moduli.
- **Mancano (non è obbligo di registrare i singoli consumatori):** registro delle consegne ad altre imprese (cliente, prodotto, lotto di produzione, quantità, data, DDT) per la rintracciabilità un passo avanti (art. 18 par. 3); collegamento lotto di produzione ↔ prodotto finito ↔ destinatario; scheda allergeni consultabile al banco (art. 19 D.Lgs. 231/2017).
- **Limiti da dire ai clienti:** la catena di impronte (SHA-256) rende rilevabile una modifica ai registri, ma non è una firma elettronica qualificata né una marca temporale qualificata: non va presentata come registro «legalmente non falsificabile». L'operatore è un nome dichiarato: per attribuire le azioni alla persona serve un account per ciascun addetto. Il ripristino da copia di sicurezza non è ancora stato provato su un progetto vuoto.
- **Prima dei clienti:** esportazione dei registri con verifica dell'integrità per l'ASL, informativa privacy e contratto con i clienti, prova di ripristino, prova di sicurezza con più utenti.
