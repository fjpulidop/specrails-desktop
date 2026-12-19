# La tua prima missione

Una missione è una conversazione con un agente sul tuo progetto. Dici cosa vuoi; l’agente legge il progetto, lo definisce con te come Spec e lo costruisce.

## Avviarne una

Scegli **Nuova missione**, oppure **Nuova spec** sul Board: entrambe aprono una conversazione nel progetto. Prima di inviare, controlla:

- **Il progetto** su cui lavora l’agente.
- **L’agente**: Claude, Codex, Gemini, Kimi o un [motore locale](../integrations/1-ai-providers.md), con il suo modello e il suo effort. Ogni missione mantiene i propri; puoi cambiarli in qualsiasi momento, e `/model` e `/effort` lo fanno dalla casella del messaggio.

## Dare all’agente indicazioni utili

Descrivi il risultato, non la soluzione. Per esempio: “Gli utenti che dimenticano la password non riescono a rientrare. Concorda con me cosa conta come fatto prima di costruire qualsiasi cosa.” Indica i limiti, il comportamento esistente e come giudicherai il risultato.

Nella casella del messaggio:

- **@** fa riferimento a un file o a una Spec; `@spec:` e `@file:` restringono l’elenco. Se il progetto ha più repository, controlla il nome del repository quando dei file hanno lo stesso nome.
- **/** mostra i comandi: `/model`, `/effort`, `/plan`, `/compact` (o `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`.
- **+** allega file o una cattura del browser. Non allegare mai password o chiavi.

## Dalla conversazione alla Spec

Mentre definite cosa costruire, l’agente si limita a leggere: può guardare il tuo codice ma non modificarlo. Quando ne sa abbastanza, scrive una scheda **Intent**. La correggi, accetti i suoi criteri e la salvi come Spec. Vedi [dall’Intent alla Spec](2-from-intent-to-spec.md).

Una volta salvata, la Spec viene costruita in questa stessa conversazione, con te (**Costruiscila dal vivo**), oppure dall’agente da solo (**Lancia su un rail…**). Vedi [dal vivo o da sola](../building/1-live-or-alone.md).

## Mentre l’agente lavora

Inviare un messaggio mentre l’agente lavora lo mette in coda per il turno successivo. Per correggere l’agente subito, usa **Indirizza** sul messaggio in attesa. **Esc** interrompe il turno. Vedi [coda e indirizzamento](3-steering-and-receipts.md).

**Piano** mostra l’elenco delle attività dell’agente man mano che avanza, e ogni chiamata a uno strumento compare come una riga che puoi aprire.

Poi: [dall’Intent alla Spec](2-from-intent-to-spec.md).
