# Aggiungere un progetto e i suoi repository

Un progetto è un prodotto con un unico insieme condiviso di Spec. Può contenere un repository, più repository, oppure cartelle aggiuntive usate solo come contesto.

## Scegliere come iniziare

Scegli **Aggiungi progetto** nella barra laterale. Specrails ti chiede come vuoi cominciare:

| Scelta | Usala quando |
| --- | --- |
| **Progetto esistente** | Il codice è già sul tuo computer o su GitHub |
| **Nuovo progetto** | Hai solo un’idea |
| **Parlarne in una missione** | Non sei sicuro di quali repository ti servano. Di’ all’agente il tuo obiettivo: trova i repository adatti, o ne crea uno, e configura il progetto con te |

Un progetto che è già in un profilo nel cloud non si aggiunge di nuovo: [aprilo dal suo profilo](../cloud/2-several-computers.md#open-projects), e le sue Spec e le sue missioni arrivano con lui.

## Aggiungere un progetto esistente

1. In **Percorso del progetto**, scegli la cartella con il tuo codice. Per prenderlo da GitHub, scegli **Clona da GitHub**, poi indica il repository e una nuova cartella per lui. La clonazione usa le credenziali Git del tuo computer.
2. Dagli un **Nome visualizzato** se ne vuoi uno. Altrimenti Specrails usa il nome della cartella.
3. Se il prodotto ha più di una cartella, apri **Configurazione multi-repository** e aggiungi le altre.
4. Scegli **Aggiungi progetto**.

Specrails controlla prima gli strumenti necessari. Se manca qualcosa di essenziale, il pulsante resta disattivato e **Maggiori informazioni** mostra come installarlo.

Il progetto compare subito nella barra laterale, e le missioni funzionano da subito. Se la preparazione del progetto non riesce, la sua riga dice **Preparazione del workspace non riuscita — clicca per riprovare**.

Aggiungere un progetto non modifica il tuo repository. Specrails tiene i propri file fuori da esso; vedi [dove vivono i tuoi dati](../settings/4-where-your-data-lives.md).

## Avviare un nuovo progetto

Scegli **Nuovo progetto**, dagli un **Nome**, scegli **Dove crearlo** e, se vuoi, scrivi **Cosa vuoi costruire?**. **Crea progetto** crea un repository Git vuoto, lo aggiunge come progetto e vi apre una missione con la tua idea come primo messaggio. Da lì definisci con l’agente cosa costruire. Se l’agente pianifica più passi, il piano può diventare una [catena](../building/4-chains.md) di Spec.

## Cambiarlo in seguito

Apri **Impostazioni del progetto ▸ Generale ▸ Repository e cartelle** per aggiungere, modificare o scollegare cartelle e scegliere il branch di integrazione di ogni repository. Una cartella senza Git è **Solo contesto**: gli agenti possono leggerla, ma nessuna Spec può modificarla.

## Più progetti sullo stesso repository

Puoi aggiungere un repository che un altro progetto usa già. I progetti sono indipendenti: ognuno ha le proprie Spec, missioni e impostazioni. Solo il codice è condiviso. Rimuovere un progetto lascia intatti gli altri.

Poi: [orientarsi](5-the-dashboard-tour.md) e [la tua prima missione](../missions/1-first-mission.md).
