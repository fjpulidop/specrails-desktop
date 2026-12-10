# Definire una spec in Explore

Explore è una conversazione con l’IA accanto a una bozza della spec. Usalo quando devi indagare o decidere qualcosa prima di costruire.

## Iniziare la conversazione

1. Clicca **Nuova spec** e scegli **Explore**.
2. Descrivi l’idea, anche se grezza. **Da un sito web** apre una pagina web e ti lascia catturarne una parte.
3. Premi **Continua**.

Chiedi all’IA di guardare come funzionano le cose oggi e di confrontare le opzioni. Rispondi alle domande che cambiano il design.

## Scegliere quanto vede l’IA {#context-scope}

Prima di continuare, apri la riga **Contesto** e muovi il cursore:

| Livello | Cosa può leggere l’IA |
| --- | --- |
| **Minimo** | Solo il tuo messaggio. Il più veloce ed economico |
| **Leggero** | Anche le tue spec |
| **Standard** | Anche le spec OpenSpec del progetto |
| **Ricco** | Anche il codice del progetto |
| **Max** | Come Ricco, e aggiunge un [Contract Layer](4-drafts-and-contract-layer.md) quando salvi |
| **Desktop** | Come Max, più i server MCP del progetto e quelli che hai approvato |

Ogni livello costa di più; la riga mostra una stima quando c’è. **Affina** attiva o disattiva ogni opzione a mano. Alcuni motori non le supportano tutte.

## Modificare la bozza

La bozza a destra cambia mentre parli, e puoi modificarla direttamente: titolo, priorità, repository, etichette, descrizione, criteri di accettazione e **Fuori ambito**.

Leggila prima di salvare. Poter leggere un repository non significa che la spec possa cambiarlo: contano solo i repository selezionati nella bozza.

## Salvarla

- **Crea spec** la aggiunge al backlog, oppure **Aggiorna spec** se stavi modificandone una esistente.
- **Rivedi** mostra prima cosa cambierà.
- **Salva come bozza** conserva la conversazione come spec in bozza. Aprila più tardi con **Continua a modificare**.
- Minimizzare tiene la conversazione a portata di mano senza salvare una spec.

Quando è pronta, mettila su [un rail](../pipeline/1-rails-and-jobs.md).
