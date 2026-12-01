# MastroLab · Registri e conformità normativa (stato al 25/11/2026)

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

## Cosa c'è già e cosa manca
- **Già attivo:** controlli di temperatura (celle e frigoriferi).
- **Prossimi registri:** ricevimento merci con lotto e scadenza, sanificazione, non conformità con azione correttiva, formazione del personale, matrice allergeni per ricetta.
- **Prima dei clienti:** pannello per rettificare un record, esportazione dei registri con verifica dell'integrità per l'ASL, informativa privacy e contratto con i clienti.
