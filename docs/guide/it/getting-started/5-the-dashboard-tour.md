# Orientarsi

Specrails ha due modalità per lo stesso progetto. Mission, dove inizi, è una conversazione con un agente. Il Board mostra le tue spec e le esecuzioni che le costruiscono.

## Mission o Board

Passa dall’una all’altra con **Missione** e **Board**, in alto nella barra laterale sinistra. Non si perde nulla: una spec creata in una missione è sul Board, e un’esecuzione avviata dal Board è nel pannello laterale della missione. In una nuova installazione il selettore compare con la tua prima spec o il tuo primo rail; vedi [cosa appare, e quando](9-glossary.md#interface-level).

| | Mission | Board |
| --- | --- | --- |
| **Cosa vedi** | Una conversazione | Elenchi di spec e rail che le eseguono |
| **Come lavori** | Dici cosa vuoi; l’agente lo fa o lo propone | Scegli le spec, le metti sui rail e le lanci |
| **Ideale per** | Esplorare, decidere, piccole modifiche, non sapere da dove partire | Pianificare molte spec, eseguirne diverse insieme |
| **Chi lancia le esecuzioni** | L’agente, entro il livello che consenti, oppure tu | Tu |

Una buona regola: inizia in Mission. Passa al Board quando sai cosa costruire e vuoi organizzare o eseguire più spec. Dal Board puoi comunque chiedere all’agente: **Cmd+Shift+A** (**Ctrl+Shift+A**) apre lì la chat con l’agente.

## Mission

Scegli **Nuova missione** e scrivi cosa vuoi nel campo di composizione. Prima di inviare, controlla tre cose:

- **Il progetto** su cui lavorerà l’agente, il modello di IA e l’effort.
- **Il livello**: cosa può fare l’agente. Clicca sul livello o premi **Shift+Tab** per cambiarlo. Una nuova installazione parte da **Autonomo**.

| Livello | L’agente può |
| --- | --- |
| **Osserva** | Solo leggere |
| **Modifica** | Creare e cambiare cose che puoi annullare |
| **Opera** | Anche lanciare esecuzioni di IA, che costano |
| **Autonomo** | Anche eliminare e fermare cose |

- **Parti da un problema**, se non sai cosa chiedere: l’agente concorda prima con te l’[intent](../missions/6-intent-mode.md).

Il **pannello laterale** a destra apre il lavoro senza uscire dalla conversazione: **Job**, **Spec**, **Analisi**, **Browser**, **Terminale** e **File**. All’inizio è nascosto; mostralo con il pulsante all’estremità destra della barra del titolo.

Poi: [la tua prima missione](../missions/1-first-mission.md).

## Board

Il Board mostra le [spec](../specs/1-specs-and-the-backlog.md) del progetto e i suoi [rail](../pipeline/1-rails-and-jobs.md). Aggiungi una spec, trascinala su un rail e premi play. Il rail la costruisce in una copia separata del tuo codice, quindi più rail possono funzionare insieme. Quando un’esecuzione termina, il rail chiede la tua revisione.

Sul Board, la barra laterale destra ha le pagine del progetto: **Dashboard**, **Job**, **Analisi**, **Codice** e **Impostazioni del progetto**.

## Cosa hanno in comune le due modalità

- **Barra laterale sinistra**: il selettore di modalità, **Loop**, **Plugin** e i tuoi progetti con le loro missioni. Ogni barra laterale è mostrata o nascosta. Usa i pulsanti alle estremità della barra del titolo; trascina il bordo di una barra per ridimensionarla.
- **Barra del titolo**: **Bacheca live**, **Analisi di tutti i progetti**, **Companion**, **Docs**, **Impostazioni** e **Inbox**. Con un tema Graphite, un sole o una luna passa tra chiaro e scuro. Vedi [ricerca, inbox e bacheca live](7-search-inbox-and-live-board.md).
- I pulsanti **Indietro** e **Avanti** nella barra del titolo riportano ai posti che hai visitato. Clic destro su uno per vedere l’elenco.

Nell’app nativa, le Impostazioni si aprono in una finestra propria, e lo stesso può valere per una [missione](../missions/5-mission-windows.md). In Mission, lo stesso vale per Loop, Plugin e per i dettagli di un job.

## La barra di stato

La barra in basso resta vuota finché non c’è nulla da dire:

- **Connessione** mostra **Riconnessione…** o **Offline** solo quando l’app perde il suo server locale.
- **Aggiornamento** compare quando è pronta una nuova versione. Vedi gli [aggiornamenti](../settings/5-updates.md).
- **Utilizzo del piano** mostra il provider più vicino al limite dell’abbonamento: ambra dall’80 %, rosso dal 90 %. Clicca per i dettagli.
- **Risorse dell'app** compare mentre il lavoro è in corso: CPU, memoria e processi. Nell’app nativa c’è anche **Mantieni il computer attivo**.
- L’**interruttore del terminale** apre il [terminale del progetto](../insights/2-the-integrated-terminal.md).

## Scorciatoie da tastiera {#shortcuts}

Premi **?** per l’elenco completo; il suo campo di ricerca cerca anche in questa guida. Su Windows e Linux usa **Ctrl** al posto di **Cmd** e **Alt** al posto di **Option**, salvo diversa indicazione nella tabella.

| Tasti | Cosa fa |
| --- | --- |
| **Cmd+K** | Cerca ed esegui azioni |
| **Cmd+B**, **Option+Cmd+B** | Mostra o nasconde la barra laterale sinistra o destra |
| **Cmd+J** | Mostra o nasconde il terminale |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Inbox |
| **Cmd+Shift+B** | Bacheca live |
| **Option+Cmd+1** a **9** | Cambia progetto |
| **Cmd+[**, **Cmd+]** (anche **Alt+←**, **Alt+→**) | Indietro, avanti |
| **Cmd+Z** | Annulla l’ultima modifica |

In una missione:

| Tasti | Cosa fa |
| --- | --- |
| **Shift+Tab** | Cambia il livello dell’agente |
| **↑** | Richiama l’ultimo prompt, da un campo vuoto |
| **Option+R** | Salta alla barra delle esecuzioni della missione |
| **P**, **H** | Mette in pausa o affida l’Intent, con la barra delle esecuzioni attiva |
| **Option+Cmd+[**, **Option+Cmd+]** | Passa da un riquadro diviso all’altro |
| **Cmd+Shift+Enter** | Ingrandisce o ripristina un riquadro |

Sul Board:

| Tasti | Cosa fa |
| --- | --- |
| **Cmd+1** a **5** | Dashboard, Job, Analisi, Agenti, Codice |
| **Cmd+Shift+A** | Chat con l’agente |
| **X** | Seleziona la spec in primo piano |
| **M** | Sposta la spec in primo piano in uno stato o su un rail |
| **Cmd+A** | Seleziona ogni spec della colonna |
