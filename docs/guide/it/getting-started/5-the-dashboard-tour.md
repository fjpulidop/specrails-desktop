# Orientarsi

Specrails ha due modalità per lo stesso progetto. Missione, da cui parti, è una conversazione con un agente. Il Board mostra le tue Spec e i rail che le costruiscono.

## Missione o Board

Passa dall’una all’altra con **Missione** e **Board** in cima alla barra laterale sinistra. Non si perde nulla: una Spec salvata in una missione è sul Board, e una Spec lanciata dal Board apre la propria conversazione. In una nuova installazione il selettore compare con la tua prima Spec; vedi [cosa compare e quando](8-glossary.md#interface-level).

| | Missione | Board |
| --- | --- | --- |
| **Cosa vedi** | Una conversazione | Le tue Spec, e i rail che le costruiscono |
| **Come lavori** | Dici cosa vuoi; l’agente lo definisce con te e lo costruisce | Guardi tutte le Spec insieme, le lanci, le concateni e le segui |
| **Ideale per** | Esplorare, decidere, costruire con l’agente | Vedere tutto, lasciare più Spec in costruzione contemporaneamente |

Una buona regola: inizia in Missione. Vai sul Board per vedere a che punto è ogni Spec.

## Missione

Scegli **Nuova missione**, seleziona il progetto, il modello di IA e lo sforzo, e scrivi cosa vuoi. Vedi [la tua prima missione](../missions/1-first-mission.md).

Il **pannello laterale** a destra apre il lavoro senza lasciare la conversazione: **Rails**, **Spec**, **Statistiche**, **Browser**, **Terminale** e **File**. All’inizio è nascosto; mostralo con il pulsante all’estremità destra della barra del titolo.

## Board

Il Board mostra le [Spec](../specs/1-specs-and-the-board.md) del progetto, ogni scheda con lo stato della sua Spec. Accanto, i [rail](../building/1-live-or-alone.md#rails-list) elencano le Spec che l’agente costruisce da solo, con le [catene](../building/4-chains.md) sopra di essi. **Nuova Spec** apre una nuova missione: ogni Spec nasce da una conversazione.

La barra laterale destra contiene le pagine del progetto: **Board**, **Statistiche**, **Codice** e **Impostazioni del progetto**.

## Cosa condividono le due modalità

- **Barra laterale sinistra**: il selettore di modalità, **Plugin**, e i tuoi progetti con le loro missioni. Ogni barra laterale è mostrata o nascosta. Usa i pulsanti alle estremità della barra del titolo; trascina il bordo di una barra laterale per ridimensionarla.
- **Barra del titolo**: **Statistiche di tutti i progetti**, **Companion**, **Docs**, **Impostazioni** e [Da gestire](7-the-inbox.md). Con un tema Graphite, un sole o una luna passa da chiaro a scuro.
- **Profili**, a sinistra nella barra del titolo, sceglie quali progetti vedi: quelli che sono solo su questo computer, o quelli di un [profilo nel cloud](../cloud/1-profiles.md).
- I pulsanti **Indietro** e **Avanti** nella barra del titolo riportano ai posti che hai visitato. Fai clic destro su uno per vedere un elenco.

Nell’app nativa, Impostazioni si apre in una finestra propria, e lo stesso può fare una [missione](../missions/5-mission-windows.md).

## Cercare e agire con ⌘K

Premi **Cmd+K** (**Ctrl+K** su Windows e Linux). Con la casella vuota, **Riprendi** elenca le tue missioni più recenti; **Cmd/Ctrl+1** a **6** ne apre una direttamente. Scrivi per cercare missioni, progetti e Spec, oppure inizia con un prefisso per cercare in una sola fonte:

| Prefisso | Cerca |
| --- | --- |
| `#` | Spec del progetto aperto; `#12` trova la Spec 12 |
| `@` | Missioni, per titolo e contenuto della conversazione |
| `/` | Impostazioni di Desktop e del progetto, aperte sul blocco giusto |
| `f:` | File del progetto aperto |
| `?` | Pagine e titoli di questa guida |
| `>` | Azioni |

La ricerca ignora maiuscole e accenti. Le azioni compaiono solo dove funzionano, e ognuna mostra la sua scorciatoia da tastiera.

## La barra di stato

La barra in basso resta vuota finché non c’è niente da dire:

- **Connessione** dice **Riconnessione…** o **Offline** solo quando l’app perde il suo server locale.
- **Aggiorna** compare quando una nuova versione è pronta. Vedi gli [aggiornamenti](../settings/5-updates.md).
- **Uso del piano** mostra il provider più vicino al limite del suo abbonamento: ambra dall’80 %, rosso dal 90 %. Cliccaci per i dettagli.
- **Risorse dell'app** compare mentre c’è lavoro in corso: CPU, memoria e processi. Nell’app nativa qui c’è anche **Mantieni il computer attivo**.
- L’**interruttore del terminale** apre il [terminale del progetto](../insights/2-the-integrated-terminal.md).

## Scorciatoie da tastiera {#shortcuts}

Premi **?** per l’elenco completo; la sua casella di ricerca cerca anche in questa guida. Su Windows e Linux, usa **Ctrl** al posto di **Cmd** e **Alt** al posto di **Option**, a meno che la tabella non dica altrimenti.

| Tasti | Cosa fa |
| --- | --- |
| **Cmd+K** | Cerca ed esegue azioni |
| **Cmd+B**, **Option+Cmd+B** | Mostra o nasconde la barra laterale sinistra o destra |
| **Cmd+J** | Mostra o nasconde il terminale |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Da gestire |
| **Option+Cmd+1** a **9** | Cambia progetto |
| **Cmd+[**, **Cmd+]** (anche **Alt+←**, **Alt+→**) | Indietro, avanti |
| **Cmd+Z** | Annulla l’ultima modifica |

In una missione:

| Tasti | Cosa fa |
| --- | --- |
| **↑** | Modifica un messaggio in coda, con la casella del messaggio vuota |
| **/**, **@** | Comandi, menzioni |
| **Esc** | Interrompe il turno dell’agente |
| **Option+Cmd+[**, **Option+Cmd+]** | Passa da un riquadro diviso all’altro |
| **Cmd+Shift+Enter** | Massimizza o ripristina un riquadro |

Sul Board:

| Tasti | Cosa fa |
| --- | --- |
| **J**, **K** | Spec successiva, precedente |
| **X** | Seleziona la Spec con il focus |
| **M** | Sposta la Spec con il focus |
| **Cmd+A** | Seleziona tutte le Spec della colonna |
