# Spec e backlog condiviso {#specs-backlog}

Una spec è l’accordo su una modifica: cosa deve succedere, dove finisce e come la controllerai. Le spec del tuo progetto formano un unico backlog, condiviso da missioni e Board.

## Scrivere una spec utile

Descrivi il problema, il comportamento che ti aspetti, i criteri di accettazione e i limiti. Fai esempi e di’ cosa succede quando qualcosa va storto. Elenca ciò che la spec lascia **Fuori ambito**, così l’agente non aggiunge idee vicine.

Ogni criterio dovrebbe essere qualcosa che puoi vedere o testare.

## Crearne una

Clicca **Nuova spec**. La finestra si apre in **Intent**: descrivi il problema, e Specrails scrive l’[intent](../missions/6-intent-mode.md) e la spec perché tu li riveda. Le altre modalità:

- [Quick](2-add-spec-quick-mode.md), per una richiesta chiara.
- [Explore](3-add-spec-explore-mode.md), per definirla in una conversazione.
- Raw, per scrivere la spec da solo, senza IA.

## Organizzare il board

Una spec è **Bozza**, **Da fare**, **In corso**, **In revisione**, **Fatto** o **Annullata**, e ha una priorità da **Critica** a **Bassa**. Scegli uno stato sopra il board per vedere solo quelle spec; **Attive** mostra tutto ciò che è ancora in movimento e **Tutte** mostra ogni spec.

Cerca con `/`, restringi l’elenco con **Filtri** e salva la disposizione con **Viste**.

Trascina una scheda per spostarla in un altro stato o su un altro rail. Con la tastiera, premi `M` su una scheda in primo piano e scegli dove va.

Per lavorare su più spec insieme, selezionale con `x`, Ctrl/Cmd-clic o Shift-clic. Una barra ti permette di spostarle, etichettarle, assegnare una priorità, metterle su un rail, lanciarle o eliminarle. **Avvia selezione** dà a ogni spec il suo rail libero.

## Triage: dimensione, rischio e loop {#triage}

Specrails stima ogni spec nuova o modificata che è in **Bozza** o **Da fare**. L’etichetta sulla scheda mostra la dimensione (da XS a XL), il loop consigliato e quanto è sicura. Passaci sopra con il mouse per leggere perché, se la modifica tocca API pubbliche, dati o sicurezza, e quali file cambierà probabilmente. **Ricalcola** ripete la stima; passa il mouse su una scheda che non ne ha una e clicca **Triage**.

Un rail senza un loop scelto parte con quello consigliato. Puoi sempre sceglierne un altro.

## Iterare con gli addendum

Quando una spec ha già del lavoro alle spalle e ne vuoi ancora, usa **Aggiungi addendum** invece di riscrivere la descrizione. È una breve nota di un solo tipo: richiesta di modifica, feedback di revisione, chiarimento o vincolo. Gli addendum aperti vanno con il lancio successivo della spec, e il pacchetto di revisione dice se ciascuno è stato applicato.

## La cronologia della spec {#spec-timeline}

Apri una spec e scegli **Cronologia** per leggere tutta la sua storia: modifiche, addendum, missioni, esecuzioni, pull request e revisioni, ognuna con un link a dove è successa. Il costo compare accanto a ciò che lo ha speso; gli importi stimati sono segnati “est.”.

**Esporta passaggio di consegne** salva quella storia come Markdown o HTML, oppure copia la descrizione di una pull request. Tutto ciò che sembra un segreto viene nascosto prima.

## Eliminati di recente {#recently-deleted}

Eliminare, spostare o rietichettare una spec avviene subito, senza conferma. Compare un messaggio **Annulla** per qualche secondo, e **Cmd/Ctrl+Z** fa lo stesso.

Una spec o una missione eliminata resta in **Impostazioni del progetto ▸ Eliminati di recente** per 30 giorni. Lì puoi ripristinarla oppure eliminarla definitivamente.

## Più repository

Una spec che cambia più repository resta una sola spec, con quei repository selezionati. Senza una selezione usa il repository principale. Vedi [un progetto, più repository](../getting-started/6-multiple-repositories.md).
