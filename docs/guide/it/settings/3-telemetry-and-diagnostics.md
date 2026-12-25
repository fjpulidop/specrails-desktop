# Diagnosticare un problema con delle prove {#telemetry}

Una segnalazione utile identifica la versione dell’applicazione, l’operazione interessata e l’errore osservabile senza esporre dati del progetto non pertinenti.

## Raccogliere lo stato rilevante

Annota il tuo sistema operativo, la versione di Specrails, il provider di IA, la missione o la Spec, il passo che non è riuscito e l’errore esatto. Se l’app sembra vuota, controlla prima la barra di stato: potrebbe aver solo perso il suo server locale, e i tuoi dati sono ancora lì.

Per una Spec, annota il suo numero, il suo stato e cosa dice il suo pannello in **Ultima verifica** e **Cosa ha fatto il supervisore**. Conserva il suo checkout e il suo branch finché l’errore non è stato capito. Per problemi del browser, indica se hai usato l’app nativa o la versione browser.

## Salvare una segnalazione

**Segnala un problema** salva uno ZIP sul tuo computer; non viene caricato nulla. Aprilo da **Impostazioni ▸ Info**, dal banner dopo un arresto del server, oppure scrivendo *segnala un problema* nella palette dei comandi. Prima di salvare, la finestra elenca ogni file e ne mostra il contenuto. Vedi [se il server locale si arresta](9-server-recovery-and-problem-reports.md#report-a-problem).

## Registro delle azioni degli agenti

**Impostazioni del progetto ▸ Audit degli agenti ▸ Registro delle azioni degli agenti** tiene un log di ciò che gli agenti hanno letto, scritto, eseguito, chiamato tramite MCP o scaricato in questo progetto, comprese tutte le azioni che la [policy di sicurezza degli agenti](../building/6-agent-safety-policy.md) ha bloccato. Scegli per quanti giorni conservarlo. Il contenuto dei file e i valori d’ambiente non vengono mai salvati. Non viene inviato nulla da nessuna parte.

## Condividere una segnalazione circoscritta

Rimuovi credenziali, token di sessione e codice sorgente non pertinente da log o screenshot. Invia i passi che riproducono il problema, e ciò che ti aspettavi, tramite l’[issue tracker](https://github.com/fjpulidop/specrails-desktop/issues) del progetto.
