# Lavorare con più missioni

Parlare con l’agente è il modo principale di lavorare con Specrails. Questa pagina spiega dov’è la chat, come tenere più missioni affiancate e cosa usa una missione.

## Dov’è la chat

- **In Missione** (da dove parti), la missione è la chat. Riempie la finestra, e la barra laterale sinistra elenca i tuoi progetti e le tue missioni.
- **Nel Board**, l’agente aspetta in una bolla fluttuante. Cliccala, oppure premi **Cmd+Shift+A** (**Ctrl+Shift+A** su Windows e Linux), per parlare mentre guardi il board.
- **Su un altro dei tuoi computer**, per un progetto in un profilo nel cloud, puoi leggere le missioni che sono su questo e [continuarle lì](../cloud/2-several-computers.md#continue-here). Un solo computer alla volta scrive in una missione.

## Vedere cosa usa una missione

**Consumo**, accanto alla casella del messaggio, mostra i token e il costo della missione, per agente: l’agente principale e i suoi sub-agenti. Ti avvisa quando la conversazione riempie gran parte della finestra dell’agente. Quando è quasi piena, `/compact` (oppure **Ricomincia con un riepilogo**) avvia una nuova sessione che conosce solo un riepilogo della missione. La tua cronologia resta.

## Lavorare in più missioni affiancate

- **Aprirne una accanto a un’altra.** Trascina una missione dalla barra laterale su quella in cui ti trovi. Oppure fai clic destro su di essa e scegli **Vista divisa**, **Apri a destra** o **Apri sotto**.
- **Avviarne una nuova accanto.** Usa la freccia accanto a **Nuova missione**: **Apri a destra**, **Apri sotto** o **Apri in una nuova finestra**.
- **Disporle.** **Dividi e disponi i riquadri**, in cima a ogni missione, sposta, scambia, massimizza o chiude un riquadro. Trascina la linea tra due riquadri per ridimensionarli. Chiudere un riquadro non ferma mai la missione.

## Tenere in ordine le missioni

- **Rinominare:** fai doppio clic sul nome nella barra laterale.
- **Filtrare:** l’icona accanto a **Progetti** mostra le missioni **Tutte**, **Attive** (al lavoro in questo momento) o **Archiviate**.
- **Preferiti:** **Aggiungi ai preferiti** tiene una missione in cima. Il telefono mostra [gli stessi preferiti](../integrations/4-mobile-companion.md).
- **Archivia** tiene una missione finita in sola lettura finché non la **Ripristina**. Le missioni eliminate di un progetto restano 30 giorni in **Eliminati di recente**, dentro il progetto.

Seleziona del testo in una missione per riutilizzarlo: **Chiedi su questo** (una domanda a parte che non viene salvata), **Aggiungi alla missione** o **Avvia una missione separata**.

## Sub-agenti {#sub-agents}

Alcuni provider dividono un’attività tra sub-agenti che lavorano in parallelo. Sono attivi per impostazione predefinita, e ognuno aggiunge costo. Disattivali in **Impostazioni del progetto ▸ Sub-agenti**, oppure scegli lì, in **Esegui i sub-agenti con**, un altro provider e un altro modello per loro.

## Connettori

Le missioni possono usare i connettori e i server MCP che hai configurato in Claude o Codex. Partono attivi, e alcuni aggiungono migliaia di token a ogni richiesta. **Impostazioni ▸ Provider di IA ▸ Connettori nelle missioni** li elenca: disattiva quelli che non ti servono. **Misura dimensioni** stima quanto aggiunge ciascuno.
