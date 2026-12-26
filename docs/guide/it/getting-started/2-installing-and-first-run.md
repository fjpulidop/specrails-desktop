# Installare e collegare il provider

Installa Specrails, controlla i suoi prerequisiti e accedi al provider che intendi usare prima di chiedere a un agente di lavorare.

## Scegliere l’applicazione

Scarica un programma di installazione per la tua macchina dalla [pagina di download](https://specrails.dev/download), che elenca i programmi di installazione pubblicati su [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Le build native sono per macOS su Apple Silicon (`.dmg`) e Windows su x64 o ARM64 (`.exe`). L’app nativa include Node.js, npm e Git di cui ha bisogno, quindi su una macchina nuova di solito non serve nient’altro da Specrails.

La distribuzione npm serve Specrails in un browser e richiede Node.js 20.19+, Git e una CLI di provider con accesso effettuato:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Apri `http://127.0.0.1:4200`. Questo non installa l’app nativa né abilita le finestre di missione separate. Evita di eseguire entrambe le distribuzioni sulla stessa porta.

In entrambi i casi, Desktop è l’unico software Specrails che installi. Specrails Core, il suo motore, è incluso.

## Completare la configurazione

Installa almeno un provider supportato e accedi con la sua CLI: Claude Code, Codex, Gemini o Kimi. In alternativa puoi collegare un [motore locale](../integrations/1-ai-providers.md). Specrails rileva le CLI installate; se manca uno strumento necessario, **Maggiori informazioni** mostra i comandi di installazione per il tuo sistema operativo, e puoi ricontrollare senza riavviare.

Non c’è nessun account da creare. Specrails si apre in Missione, e un breve tour guidato ti mostra l’app con piccole schede. La prima scheda ti fa scegliere la lingua e un aspetto chiaro o scuro; **Salta** termina il tour in qualsiasi momento.

Se i tuoi progetti sono già in un profilo nel cloud su un altro computer, [aggiungici anche questo](../cloud/1-profiles.md#second-computer).

Se vieni da Claude Code o Codex, si comincia allo stesso modo: una chat con il tuo repository. Board, Spec e rail compaiono quando diventano utili, ognuno con una nota di una riga la prima volta che lo incontri. Vedi il [glossario](8-glossary.md), oppure scegli **Mostra tutto** in fondo alla barra laterale per vederli subito tutti.

Se la configurazione segnala un runtime mancante o un aggiornamento in sospeso, risolvilo in Desktop prima di costruire qualsiasi cosa. **Impostazioni ▸ Aggiornamenti ▸ Specrails Core** mostra la versione di Core in uso e offre **Completa aggiornamento** dopo un aggiornamento interrotto; non provare a installare Core a mano. Conserva l’errore segnalato: una vista vuota non dimostra che i tuoi progetti siano stati eliminati.

Poi: [prova il progetto di esempio](3-try-the-sample-project.md) oppure [aggiungi il tuo progetto](4-adding-your-first-project.md).
