# Usare il terminale del progetto {#integrated-terminal}

Il terminale integrato ti dà una shell tua accanto alle missioni e al Board.

## Aprirlo

Premi **Cmd+J** (**Ctrl+J** su Windows e Linux) oppure usa l’interruttore all’estremità destra della barra di stato. Puoi tenere fino a dieci sessioni per progetto, ognuna nella sua scheda che puoi rinominare. Partono nella cartella del progetto con il profilo della tua shell e continuano a funzionare quando nascondi il pannello, cambi scheda o cambi progetto; solo chiudere una sessione la termina. Lo stato del pannello viene ricordato per progetto, e **Cmd+F** cerca nella cronologia.

## Controlla la cartella

Prima di eseguire un comando, controlla il progetto selezionato, il repository e la cartella corrente. In un progetto con più repository, percorsi relativi simili possono riferirsi a codice diverso. Una scheda del terminale non segue automaticamente il worktree di una consegna né un altro repository selezionato altrove.

Usa i comandi di sviluppo e di verifica documentati del progetto. Tieni visibili i servizi di lunga durata e ferma il processo che hai avviato quando non ti serve più.

## Osservare i servizi degli agenti

Per un server avviato con gli strumenti in background della missione, apri [Processi](4-background-processes.md). Quella vista conserva log limitati e l’identità del processo anche dopo che il chip live è scomparso.

L’output del terminale e i log dei processi possono contenere dati dell’applicazione o segreti. Controllali prima di copiarli o allegarli a un altro servizio.
