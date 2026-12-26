# Usare il terminale del progetto {#integrated-terminal}

Il terminale integrato ti dà una shell tutta tua accanto alle tue missioni e al tuo board.

## Aprirlo

Fuori da una missione, premi **Cmd+J** (**Ctrl+J** su Windows e Linux) oppure usa l’interruttore all’estremità destra della barra di stato. Puoi tenere fino a dieci sessioni per progetto, ognuna nella propria scheda che puoi rinominare. Queste sessioni partono nella cartella del progetto con il profilo della tua shell, e continuano a girare quando nascondi il pannello, cambi scheda o cambi progetto; solo chiudere una sessione la termina. Lo stato del pannello viene ricordato per progetto, e **Cmd+F** cerca nella cronologia di scorrimento.

Dentro una missione il terminale è una scheda della missione, non un pannello in basso, e la barra di stato non ha il suo interruttore. Usa il pulsante del terminale nella barra del titolo della missione, oppure **Cmd+J** (**Ctrl+J**) per passare dal terminale alla conversazione. **+** ne apre un altro, con un doppio clic su una scheda la rinomini e chiudendola termina la sua sessione. Mentre la missione costruisce una Spec, i nuovi terminali partono nella copia di quella Spec; altrimenti nella cartella del progetto. Le schede di una missione non vengono ripristinate dopo aver chiuso l'app. Il pulsante **▶** di un comando in una risposta lo esegue lì stesso e ne mostra l'output in un riquadro sottostante, da cui puoi interromperlo o aprirlo in una scheda del terminale.

I comandi di una missione vengono eseguiti in uno stesso terminale, quello che apre **Cmd+J**: la variabile o la cartella impostata da uno c'è anche per il successivo, e per ciò che scrivi tu. Finché uno resta in esecuzione, come un server, il successivo viene eseguito in un altro terminale, che parte nella stessa cartella e con le stesse variabili d'ambiente. Interrompere un comando gli chiede di terminare, come **Ctrl+C**; premi di nuovo per forzare l'interruzione. In entrambi i casi il terminale resta. Se lo chiudi, il comando successivo parte in uno pulito.

## Confermare la directory

Controlla il progetto selezionato, il repository e la directory corrente prima di eseguire un comando. In un progetto con più repository, percorsi relativi simili possono riferirsi a codice diverso. Un terminale aperto fuori da una missione non segue la copia di una Spec: per guardare cosa sta costruendo un agente, fai `cd` in quella copia.

Usa i comandi di sviluppo e di verifica documentati dal progetto. Tieni visibili i servizi di lunga durata, e ferma il processo che hai avviato quando non serve più.

## Osservare i servizi degli agenti

Per un server avviato da un agente, apri [Processi](4-background-processes.md). Quella vista conserva log limitati e l’identità del processo anche dopo che il chip live scompare.

L’output del terminale e i log dei processi possono contenere dati dell’applicazione o segreti. Rivedili prima di copiarli o allegarli a un altro servizio.
