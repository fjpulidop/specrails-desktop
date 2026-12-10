# Parlare con l’agente

Parlare con l’agente è il modo principale di lavorare con Specrails. Ogni conversazione è una **missione**: dici cosa vuoi, e l’agente legge il tuo progetto, scrive spec, lancia il lavoro e ti porta le decisioni.

## Dove si trova la chat

- **In Mission** (dove inizi), la missione è la chat. Riempie la finestra, e la barra laterale sinistra elenca i tuoi progetti e le tue missioni.
- **Nel Board**, l’agente aspetta in una bolla flottante. Cliccaci, oppure premi **Cmd+Shift+A** (**Ctrl+Shift+A** su Windows e Linux), per parlare mentre guardi la bacheca.

## Chiedere qualcosa

Descrivi il risultato che vuoi e i limiti. Scrivi `@` per aggiungere un file, un rail o altro contesto, e `#` per aggiungere una spec. I numeri delle spec e gli id delle esecuzioni nelle risposte sono link.

Per costruire una modifica insieme all’agente, parti dal problema: vedi [Intent](../missions/6-intent-mode.md).

Se l’agente è occupato, il tuo messaggio aspetta il suo turno. Puoi modificarlo, eliminarlo o usare **Indirizza** per consegnarlo senza fermare l’agente. Vedi [indirizzare](../missions/2-steering-and-receipts.md).

## Scegliere cosa può fare l’agente

Il livello accanto al campo del messaggio fissa il limite. Premi **Shift+Tab** per cambiarlo. Ogni livello include quelli precedenti:

| Livello | Cosa può fare |
| --- | --- |
| **Osserva** | Solo leggere; nulla cambia |
| **Modifica** | Creare e modificare spec e impostazioni |
| **Opera** | Lanciare lavoro di IA che costa |
| **Autonomo** | Eliminare e fermare cose |

Le missioni partono in **Autonomo** finché non scegli un altro livello; poi Specrails ricorda la tua scelta. Salire ad **Autonomo** ti chiede di confermare. Se un’azione richiede un livello più alto, l’agente si ferma e ti dice quale.

## Seguire il lavoro

**Piano** mostra l’elenco delle attività dell’agente mentre avanza. Quando lancia un’esecuzione, una striscia sopra il campo del messaggio mostra cosa sta facendo l’esecuzione, il tempo e il costo finora, e offre ciò che richiede da te. Clicca sulla striscia per vedere l’intera esecuzione.

## Vedere quanto è pieno il contesto

Il piccolo anello accanto al campo del messaggio mostra quanta parte della missione l’IA ha ancora in vista. Cliccaci per i valori. Quando è quasi pieno, **Ricomincia con un riepilogo** avvia una nuova sessione che conosce solo un riepilogo della missione. La tua cronologia resta.

## Lavorare su più missioni affiancate

- **Aprirne una accanto all’altra.** Trascina una missione dalla barra laterale su quella in cui ti trovi. Oppure clic destro e scegli **Vista divisa**, **Apri a destra** o **Apri sotto**.
- **Avviarne una nuova accanto.** Usa la freccia accanto a **Nuova missione**: **Apri a destra**, **Apri sotto** o **Apri in una nuova finestra**.
- **Disporle.** **Dividi e disponi i riquadri**, in cima a ogni missione, sposta, scambia, ingrandisce o chiude un riquadro. Trascina la linea tra due riquadri per ridimensionarli. Chiudere un riquadro non ferma mai la missione.

## Tenere in ordine le missioni

- **Rinomina:** doppio clic sul nome nella barra laterale.
- **Filtra:** l’icona accanto a **Progetti** mostra le missioni **Tutte**, **Attive** (in corso adesso) o **Archiviate**.
- **Preferiti:** **Aggiungi ai preferiti** tiene una missione in cima. Il tuo telefono mostra [gli stessi preferiti](4-mobile-companion.md).
- **Archivia** tiene una missione finita in sola lettura finché non la **Ripristini**. Le missioni eliminate restano in **Eliminati di recente** per 30 giorni.

Seleziona del testo in una missione per riusarlo: **Chiedi su questo** (una domanda a parte che non viene salvata), **Aggiungi alla missione** o **Avvia una missione separata**.

## Sotto-agenti

Alcuni provider dividono un’attività tra sotto-agenti che lavorano in parallelo. Sono attivi per impostazione predefinita, e ognuno aumenta il costo. Disattivali in **Impostazioni del progetto ▸ Sotto-agenti**, oppure scegli lì, sotto **Esegui i sub-agenti con**, un altro provider e modello per loro.

## Connettori

Le missioni possono usare i connettori e i server MCP che configuri in Claude o Codex. Partono attivi, e alcuni aggiungono migliaia di token a ogni richiesta. **Impostazioni ▸ Provider di IA ▸ Connettori nelle missioni** li elenca: spegni quelli che non ti servono. **Misura dimensioni** stima quanto aggiunge ciascuno.
