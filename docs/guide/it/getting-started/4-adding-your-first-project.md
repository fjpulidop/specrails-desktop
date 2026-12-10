# Aggiungere un progetto e i suoi repository

Un progetto è un prodotto con un unico backlog condiviso. Può contenere un repository, più repository o cartelle aggiuntive usate solo come contesto.

## Scegli come iniziare

Scegli **Aggiungi progetto** nella barra laterale. Specrails ti chiede come vuoi cominciare:

| Scelta | Usala quando |
| --- | --- |
| **Progetto esistente** | Il codice è già sul tuo computer o su GitHub |
| **Nuovo progetto** | Hai solo un’idea. Vedi [creare un nuovo prodotto](8-create-a-new-product.md) |
| **Parlarne in una missione** | Non sei sicuro di quali repository ti servano. Racconta all’agente il tuo obiettivo: trova i repository adatti, oppure ne crea uno, e configura il progetto insieme a te |

## Aggiungere un progetto esistente

1. In **Percorso del progetto**, scegli la cartella con il tuo codice. Per prenderlo da GitHub, scegli **Clona da GitHub**, poi indica il repository e una nuova cartella per ospitarlo. La clonazione usa le credenziali Git del tuo computer.
2. Se vuoi, dagli un **Nome visualizzato**. Altrimenti Specrails usa il nome della cartella.
3. Se il prodotto ha più di una cartella, apri **Configurazione multi-repository** e aggiungi le altre.
4. Scegli **Aggiungi progetto**.

Specrails controlla prima gli strumenti necessari. Se manca qualcosa di essenziale, il pulsante resta disattivato e **Maggiori informazioni** mostra come installarlo.

Il progetto compare subito nella barra laterale, e missioni, Intent e spec funzionano da subito. In background Specrails prepara i propri file per il progetto. Se non riesce, la riga del progetto dice **Preparazione del workspace non riuscita — clicca per riprovare**.

Aggiungere un progetto non modifica il tuo repository. Specrails tiene i propri file nella sua cartella; vedi [dove si trovano i tuoi dati](../settings/4-where-your-data-lives.md).

## Cambiarlo più tardi

Apri **Impostazioni del progetto ▸ Generale ▸ Repository e cartelle** per aggiungere, modificare o scollegare cartelle e scegliere il branch di integrazione di ogni repository. Una cartella senza Git è **Solo contesto**: gli agenti possono leggerla, ma un’esecuzione non può consegnare modifiche al suo interno.

## Scegliere cosa può cambiare una spec

Una spec senza una selezione modifica il repository principale. Seleziona ogni repository necessario a una modifica prima di lanciarla. Vedi [più repository](6-multiple-repositories.md).

## Più progetti sullo stesso repository

Puoi aggiungere un repository che un altro progetto usa già. I progetti sono indipendenti: ognuno ha le proprie spec, esecuzioni e impostazioni. Si condivide solo il codice. Rimuovere un progetto lascia intatti gli altri.

Poi: [orientati](5-the-dashboard-tour.md) e [la tua prima missione](../missions/1-first-mission.md).
