# Esplorare il tuo codice {#code-explorer}

**Codice** ti permette di leggere i file del progetto e vedere cosa Specrails ha cambiato in essi, e perché. È in sola lettura: per modificare un file usa il tuo editor o chiedilo all’agente. **Copia percorso file** copia dove si trova il file. Il riquadro **File** in una missione funziona allo stesso modo.

## Orientarsi

A sinistra ci sono tre viste:

- **File**: l’albero dei file. **Toccati dall'AI** mostra solo i file che Specrails ha cambiato; **Tutti i file** mostra tutto.
- **Cerca**: trova i file per nome (**Nomi dei file**) o per il testo al loro interno (**Contenuto**), in un repository o in tutti.
- **Attività**: le modifiche fatte da ogni esecuzione, raggruppate per repository ed esecuzione. Include il lavoro non ancora unito.

In un progetto con più repository, controlla in quale ti trovi: lo stesso percorso può esistere in due.

## Capire un file

Sopra il codice compare un riepilogo in linguaggio semplice. **Genera riepilogo** lo scrive e **Rigenera riepilogo** lo aggiorna. Il segno **Obsoleto** significa che il file è cambiato dopo la scrittura del riepilogo.

Sotto il codice, **Storia di costruzione** elenca ogni spec che ha costruito il file. **Spiega questa modifica** scrive una breve spiegazione di una di esse.

Riepiloghi e spiegazioni usano l’IA. **Impostazioni ▸ Codice** ne imposta la lingua e un **Budget mensile (USD)**.

## Seguire una spec

Funziona anche al contrario: apri una spec per vedere i file che ha toccato. Ogni modifica registrata mostra cosa ha fatto quell’esecuzione, quindi può differire dal file com’è oggi. Per il resto vedi [i dettagli dell’esecuzione](../pipeline/2-the-job-detail-view.md).
