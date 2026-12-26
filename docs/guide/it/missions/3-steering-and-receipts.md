# Mettere in coda, indirizzare e leggere le ricevute

Puoi preparare il messaggio successivo mentre un agente lavora, oppure indirizzarlo subito. Inviare un messaggio non ferma mai l’agente.

## Mettere in coda o indirizzare

In una missione di un progetto, ciò che scrivi mentre l’agente lavora si aggiunge a quello che sta facendo: legge il tuo messaggio al prossimo passo, senza fermarsi. Per lasciare un messaggio per il turno successivo, inizialo con `/queue`. In una missione senza progetto, ciò che invii mentre l’agente lavora attende il turno successivo.

I messaggi in attesa offrono **Indirizza**, l’eliminazione e **Modifica**. Con la casella del messaggio vuota, anche **↑**/**↓** scorre la coda così puoi modificare un messaggio in coda sul posto; eliminarne uno mostra **Annulla** per qualche secondo. Una volta che la consegna è in corso, queste azioni sono disattivate per evitare di cambiare un input che l’agente potrebbe aver già ricevuto.

Con Claude e Codex, l’agente riceve un messaggio indirizzato mentre lavora. Gli altri motori lo ricevono al successivo punto sicuro, o all’inizio del turno successivo. Indirizzare non annulla ciò che l’agente ha già fatto.

Scrivere nella conversazione di una Spec che viene costruita da sola la riporta dal vivo: l’agente ti risponde e smette di proseguire da solo. Vedi [dal vivo o da sola](../building/1-live-or-alone.md).

## Leggere le ricevute di consegna

| Icona | Significato |
| --- | --- |
| Una spunta grigia | **Inviato all’agente**: consegna in preparazione |
| Due spunte grigie | **Consegnato all’agente**: il messaggio è arrivato |
| Due spunte verdi | **Letto dall’agente**: l’agente ha confermato di aver letto il messaggio |

Passa il puntatore sulla ricevuta per la sua spiegazione. Una risposta successiva del modello non dimostra automaticamente che una correzione sia stata letta. **Consegna non confermata** non viene ripetuta in silenzio; esamina il messaggio prima di decidere cosa inviare di nuovo.

## Tastiera e comandi

**Esc** interrompe il turno in corso: un toast offre **Annulla** per un momento, e un secondo **Esc** lo ferma subito. **⌘↵** (Ctrl+Invio su Windows e Linux) invia anche con un menu aperto, e **⌘K** (Ctrl+K) rimette il cursore nella casella del messaggio.

Scrivi **/** all’inizio della casella del messaggio per i comandi: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`. Qualsiasi altro testo che inizia con **/** viene inviato all’agente così come l’hai scritto. Scrivi **@** per menzionare un file o una Spec: `@spec:` e `@file:` restringono l’elenco, e basta che le lettere siano in ordine (`@agcomp` trova `AgentComposer.tsx`).

Mentre l’agente lavora, quello che scrive compare mentre lo scrive, e quello che fa tra un testo e l’altro sta in una sola riga: che cosa ha letto, eseguito e modificato, e quanto ci ha messo. Aprila per vedere ogni passaggio con il suo input e il suo output. Lì le modifiche ai file mostrano che cosa è cambiato.

Una risposta lunga che arriva tutta in una volta resta sulla sua prima riga, così puoi leggerla dall’inizio; **Vai alla fine** ti porta in fondo. Se scorri verso l’alto, la conversazione resta dove l’hai lasciata. Le immagini si vedono nella conversazione: quelle che alleghi, nel tuo messaggio, e quelle che l’agente mostra dai file del tuo progetto, nella sua risposta. Fai clic su un’immagine per vederla intera.
