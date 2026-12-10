# Rivedere e consegnare la modifica

Quando un’esecuzione finisce, il suo lavoro ti aspetta in una consegna. Guarda cosa è cambiato e come è stato controllato, poi decidi cosa farne. Nulla arriva al tuo progetto o a GitHub finché non lo dici tu.

## Scegliere cosa succede a una consegna {#pr-decision}

La scheda della consegna mostra un pulsante principale per il passaggio successivo e **Revisione**, che apre il pacchetto di revisione. Il resto è sotto **Altre azioni**.

| Azione | Cosa fa |
| --- | --- |
| **Crea PR** | Esegue il push del branch e apre una pull request in bozza |
| **Pubblica** | Apre la pull request in bozza per la revisione del tuo team |
| **Integra in locale** | Unisce il risultato nel tuo branch di integrazione su questo computer. Non serve GitHub; prima confermi |
| **Passa al branch** | Mette il branch nella cartella del tuo progetto così puoi provarlo |
| **Scarta** | Chiude la consegna e riporta le sue spec nel backlog. Prima confermi |

Specrails non unisce mai una pull request: lo fai tu o i tuoi revisori su GitHub.

Di solito un’esecuzione apre una nuova pull request. Per aggiungere il suo lavoro a una già aperta, scegli **Nuova PR** sul rail prima di lanciare e seleziona la pull request, oppure digita il suo numero. L’esecuzione lavora su quel branch e vi fa il push. Le pull request da fork non si possono usare.

## Leggere il pacchetto di revisione

**Panoramica** contiene il verdetto, i pulsanti di decisione e queste sezioni, quando valgono:

- **Cosa guardare**: l’elenco breve del revisore IA con rischi, codice che nessun test copre e controlli che solo una persona può fare. Parti da qui.
- **Anteprima del merge**: se la modifica si unisce ancora senza conflitti.
- **Serve un occhio umano**: regole del progetto che nessun controllo automatico può verificare.
- **Requisiti dimostrati**: quanti requisiti della spec sono provati da un test che passa.
- **Derivazione**: per una modifica costruita in [Intent](6-intent-mode.md), quanta parte è spiegata dalla spec.
- **Da guardare prima di accettare**: avvisi, come dipendenze non installate, un punteggio basso del revisore, codice senza test o **Non verificato in locale**.
- **Cosa hai chiesto**, **Cosa è stato fatto**, **Cosa ha fatto l'agente** e **Come è stato verificato**. L’ultimo tiene separato ciò che Specrails ha misurato, ciò che l’IA ha riportato e ciò che il revisore ha valutato.

Leggi con attenzione **Non è una consegna pulita**: la modifica ha superato i controlli, ma su prove più deboli. Un controllo può essere fallito e poi passato alla riesecuzione, un controllo può essere stato escluso per tua decisione, oppure la modifica può essere stata integrata senza verificarla di nuovo.

**Modifiche** mostra ogni file modificato, in layout **Unificato** o **Affiancato**, con le note del revisore sotto le righe a cui si riferiscono. Seleziona delle righe e scegli **Chiedi una modifica all'agente** per salvare la nota sulla spec per la sua prossima esecuzione. Il pulsante **Apri in** apre il file nell’editor scelto in **Impostazioni ▸ Codice**. Usa `j` / `k` per spostarti tra i file, `n` / `p` tra le note e `v` per segnare un file come visto.

Per far cambiare qualcosa subito, scegli **Chiedi modifiche** nella Panoramica e descrivilo. L’agente continua sullo stesso branch e aggiorna questa consegna. **Butta via** la scarta.

## Quando il branch di base si è spostato

Specrails controlla ogni consegna rispetto al suo branch di base com’è adesso, senza toccare la tua cartella. Ti dice quando la modifica è in conflitto con la base, quando collide con la consegna di un altro rail e di quanti commit si è spostata la base. Serve Git 2.38 o successivo.

- **Conflitti.** Se il pacchetto offre **Risolvi e verifica**, un agente risolve il conflitto nella copia della consegna ed esegue di nuovo i controlli. La consegna originale resta disponibile, e decidi comunque tu se integrare.
- **La base ha cambiato gli stessi file.** **Integra in locale** si ferma e dice che il risultato combinato non è mai stato verificato. Scegli **Aggiorna e verifica** per aggiornare la consegna e controllarla di nuovo, oppure **Integra comunque**.

## Integrare in locale con modifiche non committate

Non serve una cartella pulita. Le modifiche che non toccano i file consegnati restano dove sono. Quelle che si sovrappongono vengono salvate in uno stash Git e rimesse a posto dopo. Se rimetterle crea un conflitto, l’integrazione resta, lo stash viene conservato e la scheda offre **Ripristina le mie modifiche**.

## Tenere verde la pull request {#pr-ci}

Dopo che crei una pull request da una missione, la conversazione offre di seguire e correggere la sua CI. Scegli **Avvia**, oppure usa **Correggi CI / conflitti** sulla consegna più tardi. Il loop **Correggi CI della PR** aspetta i controlli, corregge quelli che falliscono, risolve i conflitti con il branch di base, verifica sul tuo computer ed esegue il push sulla stessa pull request finché i controlli non passano.

Non fa mai un push forzato, non indebolisce un controllo, non pubblica, non unisce né chiude la pull request. Se non riesce a finire, si ferma e dice perché.

## Quando un’esecuzione ti chiede qualcosa {#run-questions}

Un’esecuzione può fermarsi a chiederti qualcosa invece di tirare a indovinare, nella missione, nell’inbox, sul rail e nella finestra dell’esecuzione. Non costa nulla mentre aspetta. Le domande più comuni:

- **Un controllo continua a fallire**, o passa solo a volte: prova un’altra correzione, riesegui i controlli o fermati.
- **Il revisore ha ancora obiezioni** dopo le correzioni automatiche: consenti un altro giro o fermati.
- **La modifica fa qualcosa che nessuno ha chiesto** (Intent): tienila come requisito, annullala o torna in Intent.
- **Un controllo non può essere eseguito su questo computer**: sistema il computer e riesegui, oppure lascia fuori quel controllo. Lasciarlo fuori fa contare la consegna come prova più debole.

Scegli un’opzione o scrivi la tua risposta.

## Più repository

Ogni repository ha la propria consegna e la propria pull request, e decidi su ciascuna. Se una dipende da un’altra, consegna in ordine: andare per prima viene rifiutato con **Prima unisci le pull request da cui dipende**. Puoi comunque forzarlo con **Procedi comunque**.

## Se una consegna è bloccata

Leggi il motivo sulla scheda, risolvilo e usa il pulsante che offre, come **Riprova**. Non eliminare il worktree dell’esecuzione per far sparire la scheda: potrebbe contenere l’unica copia del lavoro.
