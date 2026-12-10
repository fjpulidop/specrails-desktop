# La tua prima missione

Una missione è una conversazione con un agente sul tuo progetto. Di’ cosa vuoi ottenere; l’agente guarda il progetto, concorda con te cosa costruire e lo fa costruire.

## Dai all’agente un brief utile

Scegli prima il progetto, poi descrivi il risultato. Per esempio: “Aggiungi il recupero della password. Controlla l’API e il frontend, e concorda con me cosa significa finito prima di costruire qualsiasi cosa.” Indica i limiti, il comportamento esistente e come giudicherai il risultato.

L’agente chiede prima degli utenti, dei limiti e di come saprai che ha funzionato. Poi ti mostra una scheda [Intent](6-intent-mode.md) da concordare. Il chip **Parti da un problema** nella home della missione avvia quell’intervista.

Nel campo del messaggio:

- **@** richiama un progetto, una spec o una missione. Se il tuo progetto ha più repository, controlla il nome del repository quando i file hanno lo stesso nome.
- **#** richiama un job, un’esecuzione o un ID, e anche le spec.
- **/** mostra le azioni per il punto in cui ti trovi.
- **+** allega file o una cattura del browser. Non allegare mai password o chiavi.

## Scegliere cosa può fare l’agente {#permission-levels}

Il campo del messaggio mostra il livello di permesso della missione. **Le nuove missioni partono da Autonomo**, il livello più alto, finché non ne scegli un altro.

| Livello | Cosa può fare l’agente da solo |
| --- | --- |
| **Osserva** | Solo leggere. Nulla cambia |
| **Modifica** | Anche creare e modificare cose che puoi annullare, come le spec |
| **Opera** | Anche lanciare lavoro di IA, che costa |
| **Autonomo** | Anche eliminare cose e fermare processi, che non puoi annullare |

Clicca sul livello, oppure premi **Shift+Tab** nel campo del messaggio, per passare al successivo. Salire ad Autonomo ti chiede di confermare con **Passa ad Autonomo**; premi di nuovo **Shift+Tab** per tornare invece a **Osserva**. Puoi cambiarlo in qualsiasi momento, e il livello che scegli diventa il livello iniziale delle tue prossime missioni.

Se l’agente ha bisogno di più di quanto il livello consente, ti chiede di alzarlo. Qualunque sia il livello, l’agente scrive codice solo in una [sessione Intent](6-intent-mode.md) o su un rail, mai direttamente nella cartella del tuo progetto.

## Dalla conversazione al lavoro

Una volta concordato l’intent, scegli come proseguire:

- **Esplora** lo costruisce con l’agente in una sessione Intent isolata.
- **Delega** fa scrivere la spec all’agente perché tu la riveda, e un rail la costruisce. L’agente ti consegna una scheda di lancio con rail, motore, modello e loop già compilati; regolala e premi **Play**.

Segui i passaggi sopra il campo del messaggio. Quando il lavoro è pronto, compare una scheda di consegna. Che l’agente dica “fatto” non è la fine: guarda cosa è stato controllato e decidi.

Mentre l’agente lavora, un messaggio inviato viene messo in coda per il turno successivo. Per correggere l’agente subito, usa **Indirizza** sul messaggio in attesa. **Ferma** termina il turno.

Poi: [dirigere un agente in esecuzione](2-steering-and-receipts.md), poi [rivedere la consegna](3-review-and-delivery.md).
