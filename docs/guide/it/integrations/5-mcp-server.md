# Controllare Specrails da un’altra IA {#mcp-server}

Il server MCP di Specrails permette a un assistente di IA come Claude Code o Codex di lavorare con Specrails: leggere i tuoi progetti, definire e costruire Spec, e seguire il lavoro. L’agente nelle tue missioni usa gli stessi strumenti.

## Collegare Claude Code o Codex

Specrails MCP è attivo per impostazione predefinita. Apri **Impostazioni ▸ MCP** e fai clic su **Connetti** accanto a Claude Code o Codex, oppure esegui un comando in un terminale:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails si aggiunge alla configurazione del client, conserva una copia di backup del file, non scrive nessun token di accesso e controlla subito la connessione. Eseguirlo di nuovo non fa danni. Dopo, avvia una nuova sessione di Claude Code o Codex. **Copia comando** ti dà il comando del client stesso se preferisci eseguirlo tu. Per altri assistenti, premi **Copia configurazione** in **Configurazione del client**; non contiene alcun token.

`specrails-desktop mcp status` mostra quali client sono installati e collegati. Se qualcosa non funziona, esegui `specrails-desktop mcp doctor`. Controlla l’app, il file del token di accesso, il bridge e il Node che lo esegue, la voce di ogni client e una connessione reale, e indica la soluzione per ogni problema. Non modifica nulla. Dopo un aggiornamento di Node, fai di nuovo clic su **Connetti** se il tuo assistente non trova più Specrails.

## Decidere cosa può fare un assistente

**Impostazioni ▸ MCP** tiene gli assistenti collegati sotto quattro livelli di permesso. **Lettura** è sempre attivo; **Scrittura**, **Avvio IA** (costruire Spec e altro lavoro che costa denaro) e **Distruttivo** sono attivi per impostazione predefinita, e puoi disattivarne uno qualsiasi. Una chiamata che richiede un livello disattivato viene rifiutata con un messaggio che lo nomina. Questi livelli decidono anche cosa può fare [Companion](4-mobile-companion.md).

**Chiedi prima di spendere** (nello stesso pannello) è l’importo oltre il quale un assistente deve chiederti prima di avviare un lavoro a pagamento; consegne, pull request ed eliminazioni chiedono sempre. Gli assistenti ricevono un unico insieme compatto di 11 strumenti, con i passi successivi suggeriti e risposte nella tua lingua. Anche le tue missioni usano questo insieme.

Ogni decisione ti arriva come un breve menu con l’opzione consigliata per prima. Prima di qualsiasi cosa irreversibile, o di un lavoro a pagamento oltre il tuo limite, l’assistente mostra un’anteprima e chiede; il tuo sì vale solo per quell’azione esatta. Il server MCP vive dentro l’app e ascolta solo sulla tua macchina, quindi Specrails deve essere in esecuzione; chiudere la finestra lo lascia in esecuzione nella barra dei menu su un Mac, e nell’area di notifica su Windows e Linux.

Con un profilo nel cloud, un assistente può anche vedere che cosa fanno gli altri tuoi computer e chiedere loro del lavoro. Ha bisogno ogni volta del tuo sì per far entrare un computer, per [chiedere qualcosa a un altro](../cloud/3-ask-another-computer.md), per continuare qui ciò che sta costruendo, per togliere un progetto dal cloud e per eliminare un profilo o l’account. Un computer accetta richieste solo se lo hai permesso nella sua finestra.

## Usare i tuoi server MCP nelle missioni

**Server MCP esterni**, sempre in **Impostazioni ▸ MCP**, rende disponibili i tuoi server all’agente nelle tue missioni. Spunta un provider per attivarne uno, oppure usa **Aggiungi personalizzato**. Le missioni usano questi strumenti senza chiederti prima, quindi aggiungi solo server di cui ti fidi.

## Solo per agenti: collegare il client

Quando una persona chiede a un agente di collegarsi, leggi il [runbook dedicato alla connessione MCP](https://specrails.dev/for-agents/mcp.md). Copre la connessione con un solo comando, la registrazione manuale per Claude Code e Codex, la verifica e la risoluzione dei problemi. La versione web è Markdown semplice e non richiede JavaScript.

Tieni Specrails in esecuzione. Nessun token va nella configurazione del client. La sola registrazione non dimostra la connessione: completa `initialize`, `tools/list` e una chiamata in sola lettura, come `specrails_overview` con `{"action":"app"}`.

### Lavorare con più repository

Un progetto possiede un unico insieme di Spec. Una Spec può nominare più repository, e lo stesso percorso in due repository non è lo stesso file.

### Definire e costruire una Spec

La conversazione di una missione definisce un Intent; con il tuo sì diventa una Spec. Poi un agente la costruisce, dal vivo in quella conversazione o da solo su un rail con le sue regole, e la consegna passa per un controllo di ogni criterio e una revisione indipendente. Un assistente legge una Spec con `specrails_specs` (`record`) e la attende con `specrails_wait`; il sì, e ogni modifica della Spec, restano compito tuo.

### Leggere il risultato

Una chiamata che restituisce una risposta non dimostra che l’azione sia riuscita: leggi i suoi errori e i suoi identificatori. Non indovinare mai un id o un percorso da una vecchia conversazione.
