# Sapere cosa salvare in un backup

Il tuo codice e i dati di Specrails stanno in posti diversi. Git protegge il codice. Non protegge le tue spec, quindi fai il backup di entrambi.

## Dove si trova tutto

| Cosa | Dove | In Git? |
| --- | --- | --- |
| Il tuo codice | Le cartelle che hai aggiunto | Sì |
| La descrizione scritta di cosa deve fare ogni modifica (OpenSpec) | `openspec/` nel tuo repository | Sì, quando ne fai il commit |
| Il tuo backlog: ogni spec, con stato ed etichette | `~/.specrails/projects` | No |
| Profili degli agenti, agenti personalizzati e cronologia delle esecuzioni | `~/.specrails/projects` | No |
| Missioni e impostazioni dell’app | `~/.specrails` | No |

Specrails non cambia il tuo `.gitignore` e non lascia i propri file nel tuo repository.

> **Eliminare `~/.specrails/projects` elimina le tue spec e i tuoi profili.** Git non ne ha una copia.

## Fare un backup

1. Chiudi Specrails, così non si sta scrivendo nulla.
2. Copia l’intera cartella `~/.specrails` in un posto sicuro. **Impostazioni ▸ Info** mostra la posizione esatta del database.

Per ripristinare, chiudi Specrails e rimetti la cartella al suo posto. Tieni la copia originale finché non hai controllato i tuoi progetti. Non eliminare la cartella per risolvere un errore all’avvio: [segnala invece il problema](9-server-recovery-and-problem-reports.md).

## Prima di rimuovere un progetto

Rimuovere un progetto da Specrails non elimina mai il tuo codice, ma **elimina le spec, i profili e la cronologia del progetto**. Aggiungere di nuovo la cartella non li riporta indietro. Fai prima un backup se potrebbero servirti.

## Recuperare spazio dai worktree conservati {#retained-worktrees}

Ogni esecuzione di un rail lavora nel proprio worktree Git, una copia separata del tuo codice. Quando l’esecuzione si è conclusa, Specrails rimuove quella copia se non si perderebbe nulla. Altrimenti la conserva.

**Impostazioni ▸ Archiviazione ▸ Worktree delle esecuzioni conservati su disco** li elenca per ogni progetto, con la loro dimensione, da quanto sono inattivi e perché sono stati conservati:

1. Seleziona quelli segnati **Niente da perdere**, oppure scegli **Seleziona tutti quelli senza niente da perdere**.
2. Scegli **Rimuovi**. I branch vengono conservati, a meno che tu non scelga anche **Elimina anche i branch che non contengono nulla di nuovo**.

Non puoi selezionare un worktree con modifiche non committate, o con file che esistono solo lì.

**File conservati fuori da una PR**, nello stesso posto, elenca i file che Specrails non ha potuto confermare come propri dopo un’esecuzione. Li mette da parte invece di eliminarli. Guardali, poi elimina quelli che non ti servono.

## Trovare un’impostazione

Premi **Cmd+K** (**Ctrl+K**) e digita `/` per cercare tra tutte le impostazioni. Queste sono quelle che nessun’altra pagina spiega:

- **Impostazioni ▸ Provider di IA ▸ Agente di missione**: le tue istruzioni per ogni missione, se gli agenti possono usare repository pubblici di GitHub e dove li clonano.
- **Impostazioni ▸ Provider di IA ▸ Continua le esecuzioni fallite**: se Specrails riprova una volta da solo dopo un errore che sa come risolvere.
- **Impostazioni ▸ Provider di IA ▸ Installazioni ricordate**: gli strumenti che hai consentito alle esecuzioni di installare sul tuo computer. Revocane uno per ricevere di nuovo la richiesta.
- **Impostazioni ▸ Provider di IA ▸ Connettori nelle missioni**: quali connettori dei tuoi provider le missioni possono usare.
- **Impostazioni ▸ Codice ▸ Editor**: l’editor che usa **Apri nell’editor**.
- **Impostazioni ▸ Webhooks**: invia un messaggio a uno strumento come Slack o Zapier quando un job finisce o fallisce, o un limite giornaliero viene superato. Aggiungi l’indirizzo, scegli gli eventi e provalo con **Invia ping di test**. Con un segreto di firma, chi riceve può verificare che un messaggio venga da te.
