# Usare il terminale del progetto {#integrated-terminal}

Il terminale integrato ti dà una shell tutta tua accanto alle tue missioni e al tuo board.

## Aprirlo

Premi **Cmd+J** (**Ctrl+J** su Windows e Linux) oppure usa l’interruttore all’estremità destra della barra di stato. Puoi tenere fino a dieci sessioni per progetto, ognuna nella propria scheda che puoi rinominare. Partono nella cartella del progetto con il profilo della tua shell, e continuano a girare quando nascondi il pannello, cambi scheda o cambi progetto; solo chiudere una sessione la termina. Lo stato del pannello viene ricordato per progetto, e **Cmd+F** cerca nella cronologia di scorrimento.

## Confermare la directory

Controlla il progetto selezionato, il repository e la directory corrente prima di eseguire un comando. In un progetto con più repository, percorsi relativi simili possono riferirsi a codice diverso. Una scheda del terminale non segue il checkout di una Spec: per guardare cosa sta costruendo un agente, fai `cd` in quel checkout.

Usa i comandi di sviluppo e di verifica documentati dal progetto. Tieni visibili i servizi di lunga durata, e ferma il processo che hai avviato quando non serve più.

## Osservare i servizi degli agenti

Per un server avviato da un agente, apri [Processi](4-background-processes.md). Quella vista conserva log limitati e l’identità del processo anche dopo che il chip live scompare.

L’output del terminale e i log dei processi possono contenere dati dell’applicazione o segreti. Rivedili prima di copiarli o allegarli a un altro servizio.
