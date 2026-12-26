# La tua prima missione

Una missione è una conversazione con un agente sul tuo progetto. Dici cosa vuoi; l’agente legge il progetto, lo definisce con te come Spec e lo costruisce.

## Avviarne una

Scegli **Nuova missione**, oppure **Nuova Spec** sul Board: entrambe aprono una conversazione nel progetto. Prima di inviare, controlla:

- **Il progetto** su cui lavora l’agente.
- **L’agente**: Claude, Codex, Gemini, Kimi o un [motore locale](../integrations/1-ai-providers.md), con il suo modello e il suo sforzo. Ogni missione mantiene i propri; puoi cambiarli in qualsiasi momento, e `/model` e `/effort` lo fanno dalla casella del messaggio.

## Dare all’agente indicazioni utili

Descrivi il risultato, non la soluzione. Per esempio: “Gli utenti che dimenticano la password non riescono a rientrare. Voglio che ci riescano da soli, senza doverci scrivere.” Indica i limiti, il comportamento esistente e come giudicherai il risultato.

Nella casella del messaggio:

- **@** fa riferimento a un file o a una Spec; `@spec:` e `@file:` restringono l’elenco. Se il progetto ha più repository, controlla il nome del repository quando dei file hanno lo stesso nome.
- **/** mostra i comandi: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`.
- **+** allega file o una cattura del browser. Non allegare mai password o chiavi.

## Dalla conversazione alla Spec

Mentre definisci cosa costruire, l’agente si limita a leggere: può guardare il tuo codice ma non modificarlo. Quando ne sa abbastanza, ti mostra un **Intent** su una scheda: cosa sarà vero quando sarà finito, cosa decidi tu e cosa farà se non dici nulla. Cambi ciò che vuoi e dici di sì una volta sola. Vedi [dall’Intent alla Spec](2-from-intent-to-spec.md).

Il tuo sì lo salva come Spec e lo fa costruire. **Costruisci ora** lo fa in questa stessa conversazione, con te; **Lascia che si costruisca da solo** lo lascia su un rail, e tu continui qui con altro. Vedi [dal vivo o da sola](../building/1-live-or-alone.md).

## Mentre l’agente lavora

In una missione di un progetto, un messaggio inviato mentre l’agente lavora gli arriva al prossimo passo. Per lasciarne uno per il turno successivo, inizialo con `/queue`. **Esc** interrompe il turno. Vedi [coda e indirizzamento](3-steering-and-receipts.md).

**Piano** mostra l’elenco delle attività dell’agente man mano che avanza. Quello che l’agente scrive compare mentre lo scrive, e quello che fa tra un testo e l’altro sta in una sola riga che puoi aprire.

Poi: [dall’Intent alla Spec](2-from-intent-to-spec.md).
