# Mettere in coda, indirizzare e capire i controlli

Puoi preparare il messaggio successivo mentre un agente lavora, oppure indirizzarlo subito. Inviare un messaggio non ferma mai l’agente.

## Mettere in coda o indirizzare

Inviare durante un’esecuzione mette il messaggio in coda per il turno successivo. I messaggi in attesa offrono **Indirizza**, l’eliminazione e **Modifica**. Con il campo vuoto, **↑**/**↓** scorre anche la coda, così puoi modificare sul posto un messaggio in coda; eliminarne uno mostra **Annulla** per qualche secondo. La modifica usa il campo di composizione, così riferimenti, allegati e bozza si possono recuperare. Una volta in corso la consegna, queste azioni sono disattivate per evitare di cambiare un input che l’agente potrebbe aver già ricevuto.

Con Claude e Codex, l’agente riceve un messaggio indirizzato mentre lavora. Gli altri motori lo ricevono al successivo punto sicuro, o all’inizio del turno seguente. Indirizzare non annulla ciò che l’agente ha già fatto.

## Leggere le conferme di consegna

| Icona | Significato |
| --- | --- |
| Una spunta grigia | **Inviato all’agente**: consegna in preparazione |
| Due spunte grigie | **Consegnato all’agente**: il messaggio è arrivato |
| Due spunte verdi | **Letto dall’agente**: l’agente ha confermato di aver letto il messaggio |

Passa il mouse sulla conferma per la spiegazione. Una risposta successiva del modello non dimostra automaticamente che una correzione sia stata letta. **Consegna non confermata** non viene rieseguita in silenzio; controlla il messaggio prima di decidere cosa inviare di nuovo.

Usa **Ferma** quando vuoi che l’agente smetta di lavorare.

Per limitare ciò che l’agente può fare da solo, cambia il suo [livello di permesso](1-first-mission.md#permission-levels).

## Tastiera e comandi

**Esc** interrompe il turno in corso: un avviso offre **Annulla** per un attimo, e un secondo **Esc** lo ferma subito. **⌘↵** (Ctrl+Invio su Windows e Linux) invia anche con un menu aperto, e **⌘K** (Ctrl+K) riporta il cursore nel compositore.

Digita **/** all’inizio del compositore per i comandi: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`. Qualsiasi altro testo che inizia con **/** viene inviato all’agente così come l’hai scritto. Digita **@** per menzionare un file, una spec o un’esecuzione: `@spec:`, `@run:` e `@file:` restringono l’elenco, e basta che le lettere siano in ordine (`@agcomp` trova `AgentComposer.tsx`).

Mentre l’agente lavora, ogni chiamata a uno strumento compare come una riga con la sua durata; selezionala per vedere l’input e l’output completi. Le modifiche ai file mostrano le differenze in linea.
