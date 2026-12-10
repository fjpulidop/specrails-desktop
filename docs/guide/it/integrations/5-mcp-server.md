# Controllare Specrails da un’altra IA {#mcp-server}

Il server MCP di Specrails permette a un assistente IA come Claude Code o Codex di lavorare con Specrails: leggere i tuoi progetti, scrivere spec, lanciare rail e seguire il lavoro. L’agente delle tue missioni usa gli stessi strumenti.

## Collegare Claude Code o Codex

Specrails MCP è attivo per impostazione predefinita. Apri **Impostazioni ▸ MCP** e clicca **Connetti** accanto a Claude Code o Codex, oppure esegui un comando in un terminale:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails si aggiunge alla configurazione del client, conserva una copia di backup del file, non scrive alcun token di accesso e controlla subito la connessione. Eseguirlo di nuovo non fa danni. Poi avvia una nuova sessione di Claude Code o Codex. **Copia comando** ti dà il comando del client se preferisci eseguirlo tu. Per altri assistenti, premi **Copia configurazione** sotto **Configurazione del client**; non contiene alcun token.

`specrails-desktop mcp status` mostra quali client sono installati e connessi. Se qualcosa non funziona, esegui `specrails-desktop mcp doctor`. Controlla l’app, il file del token di accesso, il bridge e il Node che lo esegue, la voce di ogni client e una connessione reale, e indica la soluzione per ogni problema. Non cambia nulla. Dopo un aggiornamento di Node, clicca di nuovo **Connetti** se il tuo assistente non trova più Specrails.

## Decidere cosa può fare un assistente

**Impostazioni ▸ MCP** tiene gli assistenti connessi sotto quattro livelli di permesso. **Lettura** è sempre attivo; **Scrittura**, **Avvio IA** (lanciare rail ed esecuzioni che costano) e **Distruttivo** sono attivi per impostazione predefinita e puoi spegnerne qualsiasi. Una chiamata che richiede un livello spento viene rifiutata con un messaggio che lo nomina. Questi livelli decidono anche cosa può fare [Companion](4-mobile-companion.md). L’agente delle tue missioni segue il proprio [livello di permesso](6-agent-chat.md).

**Chiedi prima di spendere** (nello stesso pannello) è la cifra oltre la quale un assistente deve chiederti il permesso prima di iniziare un lavoro a pagamento; unioni, pull request ed eliminazioni chiedono sempre. Con **Strumenti MCP semplificati** attivo (l’impostazione predefinita), gli assistenti ricevono un set compatto di 15 strumenti, con suggerimenti sui passi successivi e risposte nella tua lingua. Anche le tue missioni usano questo set.

Ogni decisione ti arriva come un breve menu con l’opzione consigliata per prima. Prima di qualcosa di irreversibile, o di un lavoro a pagamento oltre il tuo limite, l’assistente mostra un’anteprima e chiede; il tuo sì vale solo per quella precisa azione. Il server MCP vive dentro l’app e ascolta solo sul tuo computer, quindi Specrails deve essere in esecuzione; chiudere la finestra lo lascia attivo nella barra delle applicazioni.

## Usare i tuoi server MCP nelle missioni

**Server MCP esterni**, sempre in **Impostazioni ▸ MCP**, rende i tuoi server disponibili all’agente nelle missioni. Spunta un provider per attivarlo, oppure usa **Aggiungi personalizzato**. Le missioni usano questi strumenti senza chiederti prima, quindi aggiungi solo server di cui ti fidi.

## Solo per agenti: collegare il tuo client

Quando una persona chiede a un agente di collegarsi, leggi il [runbook dedicato alla connessione MCP](https://specrails.dev/for-agents/mcp.md). Copre la connessione con un comando, la registrazione manuale per Claude Code e Codex, la verifica e la risoluzione dei problemi. La versione web è Markdown semplice e non richiede JavaScript.

Tieni Specrails in esecuzione. Nessun token va nella configurazione del client. La sola registrazione non dimostra la connessione: completa `initialize`, `tools/list` e una chiamata in sola lettura, come `specrails_overview` con `{"action":"app"}`.

### Lavorare con più repository

Un progetto possiede un solo backlog. Una spec può nominare più repository, e lo stesso percorso in due repository non è lo stesso file. Usa rail e loop per cambiare più repository.

### Guidare un Intent

Un agente può eseguire un intero Intent. `intent_start` invia il suo messaggio come primo turno. `intent_add_repository` aggiunge un repository all’Intent e `intent_launch_order` registra l’ordine tra le pull request dei repository. `intent_hand_off` e `intent_relaunch` accettano `options.verifyInCi` per lasciare la verifica alla CI quando un controllo non può essere eseguito qui. L’anteprima dell’affidamento nomina i repository senza controlli.

### Leggere il risultato

Una chiamata che restituisce un valore non dimostra che l’azione sia riuscita: leggi i suoi errori e identificatori. Non indovinare mai un id o un percorso da una vecchia conversazione.
