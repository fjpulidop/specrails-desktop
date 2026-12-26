# Sapere cosa salvare in un backup

Il tuo codice e i registri di Specrails vivono in posti diversi. Git protegge il tuo codice. Non protegge le tue Spec, quindi fai il backup di entrambi.

## Dove si trova tutto

| Cosa | Dove | In Git? |
| --- | --- | --- |
| Il tuo codice | Le cartelle che hai aggiunto | Sì |
| Il lavoro su una Spec | Il suo branch, e la sua copia di lavoro mentre viene costruita | Sì, una volta consegnata |
| Le tue Spec: ognuna con criteri, decisioni, prove e revisioni | `~/.specrails/projects/<project>/specs` | No |
| Missioni e impostazioni dell’app | `~/.specrails` | No |
| Una copia dei progetti in un [profilo nel cloud](../cloud/1-profiles.md) | Specrails Cloud, cifrata | No |

Specrails non modifica il tuo `.gitignore` e non lascia i propri file nel tuo repository.

> **Eliminare `~/.specrails/projects` elimina le tue Spec.** Git non ne ha una copia.

## Fare un backup

1. Esci da Specrails, così non viene scritto nulla.
2. Copia l’intera cartella `~/.specrails` in un posto sicuro. **Impostazioni ▸ Info** mostra la posizione esatta del database.

Se hai [profili nel cloud](../cloud/1-profiles.md), quella copia contiene anche le loro chiavi: conservala dove nessun altro può leggerla.

Per ripristinare, esci da Specrails e rimetti a posto la cartella. Conserva la copia originale finché non hai controllato i tuoi progetti. Non eliminare la cartella per risolvere un errore all’avvio: [segnala il problema](9-server-recovery-and-problem-reports.md) invece.

Un [profilo nel cloud](../cloud/1-profiles.md) non è un backup: ciò che elimini su un computer viene eliminato su tutti.

## Prima di rimuovere un progetto

Rimuovere un progetto da Specrails non elimina mai il tuo codice, ma **elimina le Spec e la cronologia del progetto**. Aggiungere di nuovo la cartella non le riporta indietro. Fai prima un backup se potrebbero servirti.

Se il progetto è in un profilo nel cloud, il cloud conserva le sue Spec e le sue missioni: puoi [riaprirlo qui](../cloud/2-several-computers.md#open-projects).

## Spazio su disco

Le copie di lavoro di una Spec vengono tolte dal disco da sole un giorno dopo che è stata chiusa o scartata, senza perdere nulla. Vedi [copie di lavoro e porte](../building/5-checkouts-and-ports.md).

## Trovare un’impostazione

Premi **Cmd+K** (**Ctrl+K**) e scrivi `/` per cercare tra tutte le impostazioni. Queste sono quelle che nessun’altra pagina spiega:

- **Impostazioni ▸ Provider di IA ▸ Agente di missione**: le tue istruzioni per ogni missione, se gli agenti possono usare repository GitHub pubblici e dove li clonano.
- **Impostazioni ▸ Provider di IA ▸ Connettori nelle missioni**: quali connettori dei tuoi provider possono usare le missioni.
- **Impostazioni ▸ Webhooks**: avvisare altri strumenti quando una Spec si sposta. Vedi [webhook](../integrations/6-webhooks.md).
