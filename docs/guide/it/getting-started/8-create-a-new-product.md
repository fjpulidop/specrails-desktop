# Creare un nuovo prodotto

Quando hai un’idea ma ancora nessun codice, il Project Builder la trasforma in un piano, in un nuovo repository e in un primo insieme di spec pronte da costruire.

## Descrivi l’idea

1. Scegli **Aggiungi progetto** nella barra laterale, poi **Nuovo progetto**.
2. Scegli l’IA e scrivi una o due frasi sulla tua app. Se preferisci non decidere, scegli **Sorprendimi**: il Builder propone tutto e tu approvi o cambi.
3. Rispondi alle brevi domande del Builder.

In questa fase il Builder si limita a parlare e pianificare. Funziona con le IA che possono girare in modalità di sola lettura, quindi alcune potrebbero non essere disponibili.

Puoi uscire in qualsiasi momento. Il piano viene salvato: la prossima volta che apri il Builder, riprendilo da **Continua da dove eri rimasto**.

## Approva il blueprint

Il pannello **Blueprint** si compila mentre parli: il prodotto, il flusso principale, la piattaforma, lo stack, le milestone e le eventuali ipotesi. In Mission prende il posto del pannello laterale; se non lo vedi, mostra la barra laterale destra con il pulsante nella barra del titolo o con **Option+Cmd+B** (**Ctrl+Alt+B**).

Quando tutto è deciso, scegli **Approva e genera le spec**, oppure scrivi cosa vuoi cambiare. Il Builder scrive da 5 a 10 spec per la prima milestone e ne controlla la qualità. Clicca su una spec nel pannello per leggerla per intero.

**Pronto a creare le spec?** mostra cosa manca. Se il controllo trova problemi, scegli **Chiedi al Builder di correggerli**.

## Crea il progetto

Scegli **Crea le spec**. Finché non confermi il modulo successivo, non viene scritto nulla su disco:

- **Nome del progetto** e **Posizione**: una nuova cartella, oppure una vuota.
- **Provider IA**: quelli che il progetto può usare.
- **Crea repository GitHub privato**: facoltativo. Compare se la CLI di GitHub è installata e richiede che tu abbia effettuato l’accesso.

**Crea progetto** crea la cartella e il suo repository Git, aggiunge il progetto a Specrails e mette le spec nel suo backlog con l’etichetta **M1**.

## Lancia la prima milestone

Scegli **Lancia la Milestone 1**, oppure **Apri il progetto** per dare prima un’occhiata. Per lanciarla più tardi, apri **Blueprint** nella barra laterale destra del progetto, dove puoi anche scegliere l’IA che la esegue.

Le spec vengono eseguite una alla volta, ciascuna sul proprio rail, nell’ordine delle loro dipendenze. **Quando una spec è completamente costruita, Specrails la unisce da solo nel tuo branch di integrazione locale**, così la successiva si basa su di essa. **Continua automaticamente** decide cosa succede dopo:

- **Attivo**: la spec successiva parte da sola.
- **Disattivato**: Specrails si ferma dopo ciascuna e aspetta **Avvia il prossimo rail**.

Una milestone si mette in pausa se una spec fallisce o non può essere unita. Compare allora nell’[inbox](7-search-inbox-and-live-board.md#inbox) con **Riprendi**. **Annulla catena** smette di lanciare altre spec; ciò che è già in esecuzione continua.

Per rivedere ogni modifica prima che venga unita, lancia tu stesso le spec dal Board. Vedi [rail e job](../pipeline/1-rails-and-jobs.md).

## Pianifica le prossime milestone

**Blueprint** mostra l’avanzamento di ogni milestone. Per la prossima pianificata, scegli **Genera M2**. Il Builder legge il codice che hai ora e propone le sue spec. Regolale parlando, poi aggiungile al backlog con il pulsante **Commit … specs as M2**.

Funziona solo per i progetti creati con il Builder. Per il codice che hai già, [aggiungi un progetto esistente](4-adding-your-first-project.md).
