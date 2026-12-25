# Collegare un provider di IA {#ai-providers}

Specrails funziona con l’IA che hai già: una CLI di programmazione con accesso effettuato sul tuo computer (Claude Code, Codex, Gemini o Kimi), oppure un modello che esegui tu. L’account del provider e la sua fatturazione restano tuoi.

## Collegare una CLI

1. Installa la CLI seguendo le sue istruzioni ufficiali e accedi con l’account che vuoi usare.
2. Apri **Impostazioni ▸ Provider di IA**. Specrails trova le CLI su questo computer e mostra se ognuna ha l’accesso effettuato.
3. Scegli il provider, il modello e lo sforzo in ogni missione. La Spec che definisce viene costruita con gli stessi.

Avere effettuato l’accesso non garantisce la quota per la chiamata successiva. Se una chiamata fallisce per l’accesso o per una versione vecchia, sistema il problema prima di costruire qualsiasi cosa.

## Vedere quanto resta del tuo piano

La barra di stato mostra un piccolo anello per provider che si riempie man mano che usi l’abbonamento. Cliccaci per vedere ogni finestra di utilizzo e quando si azzera. **Impostazioni ▸ Utilizzo abbonamenti** mostra lo stesso con più dettagli. I valori includono ciò che usi fuori da Specrails.

## Aggiungere un motore locale

Un motore locale è qualsiasi server con un endpoint compatibile con OpenAI.

1. In **Impostazioni ▸ Provider di IA**, scegli **Mostra connessioni dei fornitori** e poi **Aggiungi motore locale**.
2. Inserisci un id e l’**URL base dell’API**, per esempio `http://127.0.0.1:11434/v1`.
3. Se il server richiede una chiave, inserisci il **nome** della variabile d’ambiente che la contiene. Specrails non conserva mai la chiave.
4. Premi **Prova connessione**. Elenca i modelli offerti dal server.
5. Scegli un **Modello predefinito** e salva.

Il motore è poi disponibile nelle missioni.

- La **Finestra di contesto (token)** deve corrispondere alla dimensione reale del tuo server. Le missioni ne richiedono una grande: 64k token o più.
- **Loop dell'agente** è **Compatto** per i modelli piccoli (sotto circa 30B) oppure **Libero** per quelli potenti. **Consigliato per modelli piccoli** imposta le opzioni che funzionano meglio con modelli da 7–14B.
- Il **Costo** resta sconosciuto a meno che tu non inserisca le tariffe; allora è segnato come stimato.
- Gli allegati non funzionano con i motori locali.

La qualità dipende dal modello. Provalo su una Spec piccola, dal vivo, prima di lasciargli da solo un’intera modifica.

Se l’app dice che la variabile non è impostata, è perché un’app aperta dal Dock, dal Finder o dal menu Start non vede le variabili della tua shell. Impostala a livello di sistema, oppure avvia Specrails da un terminale che la contiene.

## Cosa lascia il tuo computer

Specrails tiene i propri registri sul tuo computer. Il provider che scegli riceve i messaggi, i file e i riferimenti di cui una richiesta ha bisogno. Un motore locale li riceve sul tuo server.

I progetti che metti in un profilo nel cloud vanno anche a Specrails Cloud, cifrati. Vedi [cosa va e cosa no](../cloud/1-profiles.md#what-travels).

I provider differiscono in ciò che supportano, per esempio lo sforzo di ragionamento o l’indirizzamento di una risposta in corso. Vedi [connettori e sub-agenti nelle missioni](../missions/6-organize-missions.md).
