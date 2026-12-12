# Installare e collegare il provider

Installa Specrails, controlla i prerequisiti e accedi al provider che vuoi usare prima di chiedere a un agente di lavorare.

## Scegli l’applicazione

Scarica un programma di installazione per il tuo computer dalla [pagina di download](https://specrails.dev/download), che elenca i programmi pubblicati su [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Le build native sono per macOS su Apple Silicon (`.dmg`) e Windows su x64 o ARM64 (`.exe`). L’app nativa include Node.js, npm e Git di cui ha bisogno, quindi su un computer appena configurato di solito non serve nient’altro da parte di Specrails.

La distribuzione npm serve Specrails in un browser e richiede Node.js 20.19+, Git e una CLI del provider autenticata:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Apri `http://127.0.0.1:4200`. In questo modo non installi l’app nativa né attivi le finestre di missione native separate. Evita di eseguire entrambe le distribuzioni sulla stessa porta.

In entrambi i casi, Desktop è l’unico software Specrails che installi. L’app nativa include Specrails Core, il suo motore; la distribuzione npm scarica da sé la versione di Core corrispondente quando prepara un progetto.

## Completa la configurazione

Installa e accedi ad almeno un provider supportato con la sua CLI, come Claude Code o Codex CLI. In alternativa puoi collegare un [motore locale](../integrations/1-ai-providers.md). Specrails rileva le CLI installate; se manca uno strumento necessario, **Maggiori informazioni** mostra i comandi di installazione per il tuo sistema operativo e puoi ricontrollare senza riavviare.

Non c’è nessun account da creare. Specrails si apre in Mission e un breve tour guidato ti accompagna con piccole schede. La prima ti fa scegliere la lingua e l’aspetto chiaro o scuro; **Salta** lo chiude in qualsiasi momento. Quando aggiungi un progetto, Desktop usa Core per preparare i file del flusso di lavoro: non c’è un pacchetto Core separato da installare né un comando da eseguire, e Core non include un abbonamento a un modello.

Se arrivi da Claude Code o Codex, si comincia allo stesso modo: una chat con il tuo repository. La seconda scheda dice cosa aggiunge Specrails intorno (lavoro isolato in parallelo, lavoro che avanza di notte, il tuo telefono, consegna come pull request); **Avanti** prosegue. Board, spec, rail, Intent e loop compaiono quando diventano utili, ciascuno con una nota di una riga la prima volta che lo incontri. Vedi il [glossario](9-glossary.md), oppure scegli **Mostra tutto** in fondo alla barra laterale per vederli subito.

Se la configurazione segnala un runtime mancante o un aggiornamento in sospeso, risolvi quello stato in Desktop prima di avviare implementazioni. **Impostazioni ▸ Aggiornamenti ▸ Specrails Core** mostra la versione di Core in uso e offre **Completa aggiornamento** dopo un aggiornamento interrotto; non provare a installare Core a mano. Conserva l’errore segnalato: una vista vuota non dimostra che i tuoi progetti siano stati eliminati.

Poi: [prova il progetto di esempio](3-try-the-sample-project.md) o [aggiungi il tuo progetto](4-adding-your-first-project.md).
