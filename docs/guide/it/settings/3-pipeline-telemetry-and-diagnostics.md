# Diagnosticare un problema con delle prove {#telemetry}

Una buona segnalazione identifica la versione dell’applicazione, l’operazione coinvolta e l’errore osservabile senza esporre dati del progetto non correlati.

## Annotare lo stato rilevante

Annota il tuo sistema operativo, la versione di Specrails, il provider di IA, l’esecuzione o la missione, il passaggio che è fallito e l’errore esatto. Se l’app sembra vuota, controlla prima la barra di stato: potrebbe aver solo perso il suo server locale, e i tuoi dati ci sono ancora.

Per i problemi di consegna, indica il repository, il branch e l’azione. Conserva le modifiche locali e i worktree finché l’errore non è stato capito. Per i problemi del browser, di’ se hai usato l’app nativa o la versione nel browser.

## Salvare una segnalazione

**Segnala un problema** salva uno ZIP sul tuo computer; non viene caricato nulla. Aprilo da **Impostazioni ▸ Info**, dal banner dopo l’arresto del server, oppure scrivendo *segnala un problema* nella palette dei comandi. Prima di salvare, la finestra elenca ogni file e ne mostra il contenuto: versioni e sistema operativo, impostazioni dell’app senza segreti, log del server, arresti imprevisti e momenti in cui l’app non rispondeva. Token, chiavi, password e credenziali negli URL vengono oscurati e la tua cartella home compare come `~`, ma leggi comunque i file prima di condividerli: il nome di un progetto o di un file può comunque comparire.

## Se il server locale si ferma

Specrails lo riavvia da solo e ti dice perché si è fermato. Vedi [se il server locale si ferma](9-server-recovery-and-problem-reports.md).

## Condividere una segnalazione circoscritta

Rimuovi credenziali, token di sessione e sorgenti non correlati da log o schermate. Invia i passaggi per riprodurre il problema e ciò che ti aspettavi tramite l’[issue tracker](https://github.com/fjpulidop/specrails-desktop/issues) del progetto.

## Telemetria della pipeline

La telemetria della pipeline registra in locale tracce, metriche e log dei job di pipeline in coda, nel formato standard OpenTelemetry. È attiva per impostazione predefinita nei progetti senza una scelta salvata; disattivala in **Impostazioni del progetto ▸ Telemetria ▸ Telemetria della pipeline**. Quando un job ha la telemetria, il pulsante **Esporta diagnostica** nella pagina del job scarica uno ZIP con i metadati del job, i segnali, il log e un riepilogo leggibile. Le esecuzioni dei loop e le missioni non vengono registrate. Nulla viene inviato da nessuna parte.

La stessa sezione ha l’**Audit delle azioni degli agenti**: un registro di ciò che gli agenti hanno letto, scritto ed eseguito in questo progetto. Scegli per quanti giorni conservarlo; puoi esportarlo da un job o dalla revisione. Il contenuto dei file e i valori dell’ambiente non vengono mai salvati.

## Prove di completamento

Ogni esecuzione di un loop conserva il proprio risultato, con o senza telemetria. Mostra separatamente se l’esecuzione è terminata, se il lavoro è stato accettato e cosa è stato consegnato. Vedi come [leggere il risultato dell’implementazione](../pipeline/2-the-job-detail-view.md).
