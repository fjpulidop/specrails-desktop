# Gestisci Specrails conversando (Agent Chat)

L'**Agent Chat** è un copilota che vive *dentro* Specrails e può pilotare l'intera app al posto tuo. Invece di navigare a clic tra progetti, spec, rail e analytics, basta che chiedi: *«quanti job sono andati a buon fine questa settimana?»*, *«crea una spec per il login social nel progetto API»*, *«lancia le tre spec a priorità più alta e avvisami quando finiscono»*. Porta a termine il lavoro chiamando gli strumenti stessi di Specrails — gli stessi che espone il [server MCP](mcp-server) — mentre vedi la dashboard aggiornarsi dal vivo dietro di lui.

> **Da non confondere con gli agenti della pipeline.** La sezione *Agenti* (Architect → Developer → Reviewer) riguarda *come un rail implementa una spec*. L'**Agent Chat** è un unico assistente che *gestisce l'app stessa*. Cose diverse, stessa parola.

## Come aprirlo

C'è una **bolla** fluttuante in fondo alla finestra: cliccala per aprire il pannello, oppure premi **⌘⇧A** (**Ctrl+Shift+A** su Windows/Linux) da qualsiasi punto. Il pannello è una finestra vera che puoi spostare, ridimensionare, massimizzare e rimettere nella bolla; ricorda dove l'hai lasciato.

È **non modale di proposito**: la dashboard dietro resta viva, così quando l'agente lancia un rail o crea una spec la vedi comparire in tempo reale — non stai guardando uno schermo congelato.

## Riusare il testo selezionato

Seleziona del testo in una conversazione di missione per aprirne il menu contestuale.

**Chiedi su questo** apre una conversazione a parte sulla selezione, come una rapida domanda "a proposito". Scrivi una domanda, oppure premi Invio con la casella vuota per farti spiegare il testo nel contesto di questa missione. La risposta usa la conversazione precedente della missione, e puoi fare domande successive. Non viene salvato nulla: la missione, il suo compositore e la sua sessione dell'agente non vengono toccati, e chiudendo la finestra la conversazione a parte viene scartata. Il piè di pagina indica il modello che ha risposto.

**Aggiungi alla missione**
la invia a quella stessa missione, usando la sua coda normale se è occupata, e
conserva la bozza non finita del tuo compositore.

**Avvia una missione separata** offre **Da zero** (solo la selezione) e
**Con contesto · Fork** (la cronologia e i suoi allegati fino all'ultimo messaggio
coperto dalla selezione, incluso). Entrambe aggiungono un riquadro diviso, mantengono i
riquadri esistenti e mettono il testo selezionato nel nuovo compositore per modificarlo. Premi Invio
quando sei pronto; aprire la missione non invia nulla. Il fork usa una propria
sessione dell'agente e copie dei file, e mostra il titolo della missione originale.
Le card ereditate sono registri in sola lettura; le loro azioni non vengono ripetute.

Puoi anche fare clic destro sulla selezione o premere **Shift+F10**. Usa le frecce per
muoverti nel menu ed **Esc** per chiuderlo. Seleziona messaggi già confermati;
il testo ancora in streaming o in attesa in coda non è ancora disponibile.

## Più missioni affiancate {#split-view}

Fai clic destro su una missione nella barra laterale (o premi **Shift+F10**) e scegli **Vista divisa**, **Apri a destra** o **Apri sotto**. La vista divisa la mette accanto alla missione in cui ti trovi se c'è spazio per entrambe, altrimenti sotto. Per aprire una **nuova** missione accanto a quella attuale, usa la freccia di **New mission** (oppure clic destro o tieni premuto): **Apri a destra**, **Apri sotto** o, nell'app desktop, **Apri in una nuova finestra**. Puoi anche trascinare il pulsante **New mission** su una missione: si illumina la metà in cui si aprirà e al rilascio si apre lì (Esc annulla). Le missioni nella barra laterale si trascinano allo stesso modo: rilasciane una accanto a una missione per aprirla lì, o su un altro riquadro per spostarla (la missione del riquadro principale resta dov'è). Per rinominare una missione, scegli **Rinomina** nello stesso menu o fai doppio clic sul suo nome nella barra laterale: il nome diventa un campo con tutto il testo selezionato; **Invio** salva, **Esc** mantiene il nome precedente e un nome vuoto torna al titolo automatico.

- **Ridimensiona** trascinando la linea tra due missioni. Si aggancia al centro; un doppio clic divide lo spazio in parti uguali. Con la linea selezionata, le frecce la spostano (Shift per passi più ampi) e Home la centra.
- **Menu del layout** (il pulsante a colonne nell'intestazione di ogni missione): apri un'altra missione a destra o sotto, sposta la missione a sinistra, destra, su o giù, scambiala con un'altra, massimizzala, uniforma tutte le missioni o chiudila. Le opzioni che renderebbero una missione troppo piccola (meno di circa 360 × 240 px) sono disattivate.
- **Scorciatoie:** **⌥⌘]** / **⌥⌘[** missione successiva o precedente, **⌘⇧↵** massimizza o ripristina, **⌥⌘=** uniforma, **⌥⌘W** chiudi la missione corrente (su Windows/Linux, Ctrl+Alt al posto di ⌥⌘ e Ctrl+Shift+Invio).
- **Finestre piccole:** quando le missioni non entrano più, si impilano: una fila di schede in alto sceglie quella visibile e le altre continuano a funzionare. La scheda aperta porta i controlli della missione (divisione, chiusura e menu ⋮) accanto al nome, e un doppio clic su una scheda rinomina la missione; quando la finestra si allarga tornano nell'intestazione di ogni missione.

Il layout e le sue dimensioni vengono ricordati in questa finestra tra un riavvio e l'altro; le missioni archiviate o eliminate vengono escluse. Chiudere il riquadro di una missione non la ferma né la elimina mai.

Quando l'agente scrive mentre sei via (app in background o un'altra missione aperta), una linea **Nuovo** segna da dove ha iniziato; resta mentre leggi e sparisce quando scrivi in quella missione.

## Quanto è pieno il contesto {#context-ring}

Un piccolo anello accanto alla casella del messaggio mostra quanta parte della finestra di contesto della missione ha usato la sessione del provider, secondo quanto riportato dal provider. Cliccalo per vedere i token usati, la dimensione della finestra e il modello. Quando il provider non indica la finestra, o ha appena compattato il contesto, l'anello resta vuoto e dice cosa è sconosciuto. I provider compattano il contesto da soli quando si riempie.

**Ricomincia con un riepilogo.** Dal popover dell'anello (il pulsante principale quando il contesto è pieno al 75 %), Specrails scrive un riepilogo della missione: obiettivo, decisioni, stato attuale e prossimi passi. Il tuo messaggio successivo avvia quindi una nuova sessione del provider che conosce solo quel riepilogo. La conversazione resta nella cronologia, e una riga compressa **Sessione rinnovata · riepilogo** mostra cosa sa la nuova sessione. Prima ti chiede conferma, e non è disponibile mentre un turno è in corso o mentre la missione è in Intent, che usa una sessione propria.

## Prerequisito: il server MCP

L'Agent Chat gestisce l'app tramite il **server MCP di Specrails** integrato, quindi deve essere attivo. Se non lo è, il pannello si apre con un banner **Attiva Specrails MCP** con un clic: premilo e sei pronto (senza riavvio). Vedi [Controlla Specrails da qualsiasi IA](mcp-server) per i dettagli; non viene installato nulla, è tutto locale sulla tua macchina.

## Scegliere su cosa lavora

L'intestazione ha un **selettore di progetto**. Scegli un progetto e tutto ciò che chiedi è circoscritto a esso — *«lancia quelli ad alta priorità»* si risolve su quel progetto. Lascialo su **Home** e l'agente lavora sull'intera configurazione: può elencare o creare progetti e rispondere a domande che abbracciano tutto. Se chiedi qualcosa di specifico di un progetto stando su Home, ti chiederà quale (o si offrirà di crearne uno) invece di indovinare.

Scegliere un progetto qui **non** sposta la tua dashboard: l'obiettivo dell'agente e ciò che stai guardando sono indipendenti.

## Livelli di permesso — le redini le tieni tu

L'agente può toccare tutta l'app, quindi decidi tu quanta libertà ha tramite un **livello** che cambi dal vivo premendo **Shift+Tab** (lo stesso ciclo usato da Claude Code). Ogni livello include tutto ciò che sta sotto:

| Livello | Cosa può fare |
|---|---|
| 👀 **Osserva** | Sola lettura — elencare e ispezionare progetti, spec, job, analisi. Nulla cambia. |
| ✍️ **Modifica** | Quanto sopra **+** creare e modificare (spec, impostazioni, configurazione dei rail) — modifiche reversibili. |
| ⚡ **Opera** | Quanto sopra **+** avviare lavoro di IA che **costa denaro** (rail, generazione di spec). |
| 🔥 **Autonomo** | Quanto sopra **+** eliminare e fermare cose — azioni irreversibili. |

Inizia da **Osserva** e alza il livello solo quando vuoi che l'agente agisca. Se prova qualcosa oltre il livello attuale, si ferma e ti dice esattamente quale livello attivare — non aggira mai il limite. Questo è distinto dai livelli di Impostazioni ▸ MCP, che regolano gli assistenti *esterni*; il livello qui riguarda solo questo agente interno all'app.

Alzare il livello **ad Autonomo** non avviene mai con un solo tasto: Shift+Tab da Opera mostra un avviso con **Passa ad Autonomo**, e un altro Shift+Tab torna invece a Osserva. Abbassare il livello è sempre immediato.

## Alcune cose che puoi chiedere

Una volta su **Opera**, prova:

> *«Elenca ogni spec da fare nel progetto API, poi lancia le tre a priorità più alta su rail separati e tienile d'occhio.»*
>
> *«Quanto ho speso questa settimana, suddiviso per progetto?»*
>
> *«Crea una spec per un interruttore modalità scura nel progetto web, con Contract Layer.»*
>
> *«Qualcosa è fallito nell'ultimo lotto — trova i job falliti e riassumi il perché.»*

Le risposte arrivano fluide e già formattate (titoli, tabelle, elenchi), ciascuna con un piccolo pulsante **copia**. Un'etichetta di stato in basso mostra cosa sta facendo l'agente in questo momento — *Sto pensando…*, *MCP · jobs*, *Terminal* — così conosci sempre il suo stato.

I blocchi di codice mostrano il linguaggio e hanno il proprio pulsante **copia**. Se scorri verso l'alto mentre l'agente sta ancora scrivendo, sopra la casella compare la pillola **Nuovi messaggi**: cliccala per tornare all'ultima risposta.

## Dettagli pratici

- **Clicca ciò che menziona.** In una missione fissata a un progetto, i numeri di spec (`#12`) e gli id di job/run nelle risposte dell'agente sono chip cliccabili: una spec apre il modale di dettaglio della board, un id di job apre la vista del job dal vivo. Se il riferimento non esiste più, compare una discreta nota "non trovato".
- **Una striscia per le tue esecuzioni.** Quando l'agente avvia del lavoro, un'unica striscia appena sopra la casella del messaggio lo segue: cosa sta facendo l'esecuzione, in parole semplici («Scrittura della spec dalle tue modifiche»), quante esecuzioni sono terminate, il tempo e il costo reale finora (`—` finché il provider non fattura). Quando un'esecuzione ha bisogno di te — creare la PR, riprovare, tornare in Intent — la striscia lo dice con un'icona e a parole e offre quell'unica azione; fai clic sulla striscia per aprire la scheda completa dell'esecuzione appena sopra (Esc la chiude). Con più esecuzioni, la striscia mostra prima quella che ha bisogno di te e un piccolo selettore («Rail 1 · Rail 2 · +1»). La conversazione conserva solo ciò che è successo — «Avviato su Rail 1», «Rail 1 non riuscito: …», «Consegnato: PR #812» — e ogni riga apre la sua esecuzione. Le missioni in attesa della tua decisione mostrano un punto nell'elenco delle missioni. Le azioni che avviano una nuova esecuzione a pagamento (**Rilancia**, **Recupera e riprova**) o che altri vedono (Crea PR, Pubblica) non partono mai dalla striscia: apre la scheda con il focus su quel pulsante, così confermi lì.
- **La striscia da tastiera.** **⌥R** (**Alt+R** su Windows/Linux) passa dalla casella del messaggio alla striscia della missione in cui ti trovi; premilo di nuovo per mostrare o nascondere i dettagli dell’esecuzione, e **Esc** ti riporta dov’eri. Fuori da un campo di testo, **⌥[** e **⌥]** passano da un’esecuzione all’altra. Con la striscia attiva, **P** sospende o riprende un Intent e **H** lo affida; queste lettere non fanno nulla altrove. Premi **?** per l’elenco completo.
- **Segui il piano di lavoro.** Mentre l’agente lavora, il pulsante **Piano** apre il suo **Piano di lavoro**: cosa si è proposto di fare e a che punto è. Segue in diretta l’elenco di attività dell’agente stesso, passo dopo passo (l’elenco di attività di Claude, il piano di Codex).
- **Cronologia dei prompt.** Con la casella vuota, premi **↑**/**↓** per scorrere ciò che hai chiesto prima (mostrato attenuato mentre scorri); inizia a scrivere per modificarlo, oppure premi Invio per inviarlo.
- **Modifica la coda.** Hai inviato altro mentre l'agente era occupato? Finché ci sono messaggi in coda, **↑**/**↓** scorre *quelli*: la casella mostra il selezionato, lo modifichi sul posto e **Invio lo salva di nuovo in coda** (Esc annulla; la tua bozza non inviata torna com'era).
- **Rispondi con un tasto.** Quando l'agente propone delle scelte, ogni chip ha un numero: premi **⌥1**…**⌥9** (**Alt+1**…**Alt+9** su Windows/Linux) con la casella vuota per sceglierne una.
- **Annulla l'eliminazione di un messaggio in coda.** Eliminando un messaggio in coda compare **Annulla** per qualche secondo; lo rimette in coda.
- **Riduci a icona, senza perdere nulla.** Clicca la ✕ per rimettere il pannello nella bolla — la conversazione continua a girare. Riaprilo e atterri sull'ultimo messaggio; nulla viene riscritto.
- **Nuova conversazione.** Il pulsante **+** avvia un thread pulito; la cronologia vive a livello di app, sopra qualunque singolo progetto.
- **Cambia missione e archivia.** Il selettore accanto al progetto ordina le conversazioni dalla più recente, indica agenti al lavoro e messaggi in coda e offre la ricerca oltre otto missioni. **Archivia** conserva una missione e la cronologia senza scadenza; il lavoro in corso deve terminare prima. Le archiviate si aprono in sola lettura. **Ripristina** riabilita i messaggi. Solo una missione archiviata offre **Elimina**, con conferma, verso **Eliminati di recente** per 30 giorni. **Annulla** (o **⌘Z**) la riporta tra le archiviate.

Nella barra laterale Missione espansa, l'icona del filtro accanto a **Progetti** apre tre scelte: **Tutte** (tutte le missioni non archiviate, predefinita), **Attive** (solo quelle al lavoro adesso) e **Archiviate**. La scelta vale per Preferite, Non assegnate e tutti i progetti insieme e viene ricordata dopo il ricaricamento. Finché è attiva **Attive** o **Archiviate**, l'icona resta evidenziata con un punto, così sai sempre che l'elenco è filtrato.

Le missioni preferite appartengono alla missione, non a una finestra: tutte le finestre di Specrails, l'app Companion e l'MCP vedono e modificano gli stessi preferiti.

- **Trova una missione da ovunque.** Premi **⌘K** (o il pulsante **Cerca** della barra laterale in modalità Agente) e digita un frammento qualsiasi che ricordi — una parola del titolo *o* di ciò che è stato detto dentro. Le missioni corrispondono all'istante per titolo dalla memoria e, un battito dopo, arrivano le corrispondenze per contenuto con il passaggio evidenziato, più il progetto fissato e l'ultima attività. In modalità Agente le missioni sono il primo gruppo; sulla board stanno subito dopo i Progetti. Invio apre la missione.

## Card di lancio e card di esecuzione

- **L'agente propone, tu premi Play.** Chiedigli di mettere delle spec su un rail ("prepara #12 e #14 su un rail") e, invece di descriverlo, ti consegna una **card di lancio**: il rail (o uno nuovo), le spec, engine, modello, sforzo, profilo, loop, PR di destinazione e branch base opzionali — tutto precompilato con la sua raccomandazione e tutto modificabile. Cambia ciò che vuoi e premi **Play**. Se dici "lancialo adesso", lancia direttamente.
- **Una sola card segue l'esecuzione.** Dopo Play la proposta si congela come "Lanciato → Rail N" e una **card di esecuzione** prende il testimone: stato, tempo trascorso, cosa sta facendo la pipeline, pulsante log e Stop. Quando il lavoro è pronto per la revisione, la stessa card diventa la solita card PR (crea PR, integra in locale, scarta).
- **I fallimenti parlano.** Se un'esecuzione fallisce o si blocca, la card mostra il motivo in chiaro e offre le opzioni reali — Riprendi, Recupera, Approva, Rilancia, Scarta — e l'agente pubblica un breve resoconto di cosa è successo e cosa consiglia. Non riprende né rilancia mai da solo; decidi tu dalla card.
- **Senza git niente fase PR.** Un progetto senza repository git (o senza commit) ha comunque una card di esecuzione — progresso, log, fallimento e recupero — ma non c'è branch né passaggio PR; la card lo dice.
- **`@rail-N`.** Digita `@` e scegli un rail per citarlo nel messaggio, con le sue spec e se è libero, occupato o in attesa di decisione.

## Sotto-agenti

Alcuni provider possono affidare parti di un compito a **sotto-agenti**: aiutanti che lavorano in parallelo e proseguono dopo la risposta dell'agente. I sotto-agenti sono **attivi per impostazione predefinita**; disattivali per progetto se vuoi contenere i costi, perché moltiplicano il costo di una richiesta.

- **Disattivali per progetto.** Apri **Impostazioni → Sotto-agenti** del progetto e disattiva **Consenti sotto-agenti in questo progetto**. Vale per missioni, esplorazione e rifiniture del progetto; le pipeline Implement non sono mai interessate. Le missioni senza progetto seguono **Impostazioni → Provider di IA → Consenti sotto-agenti nelle missioni senza progetto**.
- **Scegli chi li esegue.** In **Esegui i sotto-agenti con**, l'opzione predefinita **Come l'agente della missione** lascia che il CLI della missione li avvii nativamente: è la più veloce e condividono la sua cache del prompt. Scegli invece provider, modello ed effort per combinare provider — ad esempio una missione Codex con sotto-agenti Claude. Le missioni che usano già quel provider restano native con quel modello; con un altro provider Specrails avvia da sé ogni sotto-agente, che parte a freddo e può costare di più, ma ti dà più controllo e mostra il costo reale di ciascuno. Specrails chiede conferma prima del cambio, e quei sotto-agenti mostrano un badge del provider nella missione.
- **Guardali lavorare.** Gli agenti avviati da una risposta compaiono come una riga compatta sotto quella risposta. Resta aperta mentre lavorano e, quando finiscono tutti, si chiude in un riepilogo con tempo e token totali. Espandi una riga per leggerne il risultato e il costo, o seguirne l'attività dal vivo. Ogni avvio resta al suo punto della conversazione, quindi i successivi non si mescolano mai ai precedenti. Ferma un agente in corso dalla sua riga, o tutti dalla riga di riepilogo.
- **L'agente riprende da solo.** Quando gli agenti in background finiscono, l'agente prosegue e pubblica ciò che hanno trovato, con l'etichetta *Proseguito dopo gli agenti in background*.
- **Cambiare l'impostazione è sicuro.** Una missione con agenti attivi applica la modifica quando finiscono; te lo segnala e offre **Ferma gli agenti e applica ora**.
- **Niente si riavvia di nascosto.** Gli agenti interrotti da un riavvio restano segnati come interrotti; **Rilancia** si limita a preparare un messaggio che chiede all'agente di rifare quel lavoro.

## Connettori nelle missioni {#connectors}

Le missioni possono usare i connettori e i server MCP già configurati in ogni provider: i tuoi **connettori dell'account claude.ai** (Google Drive, Gmail…) e i server in `~/.claude.json` quando la missione usa Claude, i server in `~/.codex/config.toml` su Codex e quelli di Gemini su Gemini. Apri **Impostazioni → Provider di IA → Connettori nelle missioni** per vederli, raggruppati per provider.

- **All'inizio è tutto attivo.** Anche un connettore aggiunto in seguito. Disattiva quelli che alle tue missioni non servono: ognuno può aggiungere migliaia di token a ogni richiesta.
- **Dimensioni.** **Misura dimensioni** avvia una volta ogni server MCP locale e mostra quanti strumenti ha e quanti token occupano circa le loro definizioni. Claude invia queste definizioni per intero a ogni richiesta; Codex le carica solo quando l'agente cerca uno strumento, quindi su Codex un connettore non costa quasi nulla finché non viene usato.
- **L'MCP di Specrails non viene mai caricato due volte.** Se la configurazione di un provider elenca anche il server di Specrails, appare come sempre escluso: la missione ha già il suo.
- **Alcune righe non si possono cambiare.** Un server disattivato nella configurazione del provider resta disattivato; uno aggiunto tramite **Server MCP esterni** segue quell'impostazione; Kimi carica i suoi server da sé.
- **I tuoi server MCP di Claude aspettano la ricerca degli strumenti.** Le missioni Claude non caricano ancora i server di `~/.claude.json`: senza caricamento degli strumenti su richiesta, un server grande (alcuni hanno centinaia di strumenti) riempirebbe il contesto. Verranno caricati quando Claude potrà cercare gli strumenti su richiesta.
- **Una modifica si applica al turno successivo.** Quel turno ricostruisce una volta la cache dei prompt del provider, quindi costa un po' di più. **Aggiorna** rilegge le configurazioni dei provider.

## Alcune cose da sapere

- **Opera e Autonomo costano denaro** perché eseguono IA. L'agente mette in evidenza le azioni che generano costi prima di eseguirle; tieni il livello su Osserva o Modifica se vuoi solo guardare e mettere in ordine.
- **L'agente vale per tutta l'app**, non è legato al progetto che hai aperto — ecco perché ha un proprio selettore e la sua cronologia non è per progetto.
- **È capace solo quanto glielo consente l'MCP.** Se un'intera area sembra off-limits, verifica che il server MCP sia attivato.
