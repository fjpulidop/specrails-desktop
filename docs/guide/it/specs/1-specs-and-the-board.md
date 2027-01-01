# Le Spec e il Board {#specs-backlog}

Una Spec è l’accordo per una modifica: il problema, il risultato e i criteri di accettazione. Le Spec del tuo progetto formano un unico elenco, condiviso da missioni e Board.

## Da dove viene una Spec

Ogni Spec nasce da una conversazione. **Nuova Spec** sul Board (**⌘↵**) apre una nuova missione nel progetto; l’agente scrive l’[Intent](../missions/2-from-intent-to-spec.md), e il tuo sì lo salva. Un Intent che aspetta il tuo sì compare già sul Board.

## Il suo stato

Ogni scheda mostra lo stato della sua Spec:

| Stato | Cosa significa |
| --- | --- |
| **Intent** | Aspetta il tuo sì |
| **Salvata** | Pronta da costruire |
| **In costruzione** | Un agente la costruisce con te. Quella che costruisce da solo mostra lo stato del suo [rail](../building/1-live-or-alone.md#rails-list), per esempio **Al lavoro da sola** |
| **Fermata** | Costruita da sola, si è fermata; la scheda dice quale regola l’ha fermata |
| **Consegnata** | La sua pull request è aperta |
| **Chiusa** | Il suo lavoro è integrato: la pull request è stata unita, oppure l’hai chiusa tu |
| **Scartata** | Messa da parte; si può ripristinare |

Una Spec in una [catena](../building/4-chains.md) mostra il suo posto, per esempio **2/3**. Scegli uno stato sopra il board per vedere solo quelle Spec.

Una scheda segue la sua Spec. Spostare una scheda a mano sposta la sua Spec solo dove ha senso: tra le scartate, oppure tra le chiuse quando è consegnata. Gli altri spostamenti vengono rifiutati, perché una Spec cambia stato man mano che viene costruita.

## Aprire una Spec

Fai clic su una scheda per leggere la Spec come documento: il problema, il risultato e i criteri, le decisioni e gli emendamenti, la prova di ogni criterio, i rilievi della revisione, le regole che aveva, la sua pull request e un collegamento alla sua conversazione. Vedi [dentro una Spec](2-inside-a-spec.md).

## Organizzare il board

Cerca per titolo, numero o etichetta, restringi l’elenco con **Filtri** e salva la disposizione con **Viste**.

Per agire su più Spec insieme, selezionale con `x`, Ctrl/Cmd-clic o Maiusc-clic. Una barra ti permette di etichettarle, dar loro una priorità o eliminarle.

## Eliminati di recente {#recently-deleted}

Eliminare o rietichettare una Spec avviene subito, senza conferma. Un messaggio **Annulla** compare per qualche secondo, e **Cmd/Ctrl+Z** fa lo stesso.

Una Spec o una missione eliminata resta in **Impostazioni del progetto ▸ Eliminati di recente** per 30 giorni. Lì puoi ripristinarla o eliminarla definitivamente. Se elimini una Spec in costruzione, la costruzione si ferma. La sua catena va avanti senza di lei, e se la ripristini torna al suo posto. Eliminare non è scartare: una Spec scartata resta sul Board, con il suo lavoro.
