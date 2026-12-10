# Vedere quanto spendi

Analisi mostra dove va la tua spesa in IA e ti permette di fissare dei limiti.

## Leggere la pagina Analisi

La pagina **Analisi** di un progetto conta ogni chiamata di IA di quel progetto: rail, loop e job, scrittura delle spec, riepiloghi dei file, analisi degli errori e i turni di missione e di Intent legati al progetto. Le missioni senza un progetto associato sono contate solo nella vista di tutti i progetti. Ogni chiamata appartiene a una di cinque categorie che dicono perché è stata spesa: **Implementazione**, **Missioni**, **Spec**, **Codice** e **Supporto**.

Dall’alto in basso trovi:

- **Spesa**: il totale del periodo, confrontato con quello precedente.
- **Dove sono finiti i soldi** e **Timeline giornaliera**.
- **Per provider** e **Modelli**.
- **Budget**.
- **Top spec**: le più costose.
- **Tutte le invocazioni**: ogni chiamata di IA, una per riga.
- **Altre ripartizioni**: tempo fino alla decisione, economia dei loop e altri confronti.

Filtra per periodo, categoria e motore in alto. Il menu di esportazione scarica un riepilogo o ogni riga, in CSV o JSON, con gli stessi filtri. Il costo di una spec compare sotto il suo titolo. Per tutti i progetti insieme, scegli **Analisi di tutti i progetti** nella barra del titolo.

## Confronta cose confrontabili

Controlla provider, modello, durata, token e costo dell’esecuzione, dove disponibili. Un importo non disponibile non significa un’esecuzione gratuita. Il costo stimato (per i motori che non lo riportano) è segnato come tale, e quando ogni motore è su un abbonamento il totale è una stima equivalente alle API, non denaro addebitato. Abbonamenti dei provider, limiti dell’account e costi di strumenti esterni sono separati dalla cronologia locale di Specrails.

Confronta esecuzioni con ambito e criteri di accettazione simili. Includi i nuovi tentativi e il lavoro di revisione: un primo tentativo economico può dare un risultato finale più costoso. Le esecuzioni fallite e interrotte restano fuori dalle medie dei costi ma contano nel totale delle esecuzioni e nel tasso di errori.

## Fissare i limiti di spesa {#daily-budget}

Apri **Analisi** di un progetto e vai a **Budget**. Puoi impostare:

- **Limiti giornalieri, settimanali e mensili**, per questo progetto o per l’intera app. Seguono la tua ora locale.
- **Un limite per esecuzione.** Un’esecuzione si ferma e te lo chiede quando il suo costo raggiunge la cifra.

Lascia vuoto un campo per nessun limite. Vale il più basso tra i limiti del progetto e quelli dell’app.

Quando un limite viene raggiunto, la coda si ferma, i rail non partono e un loop in corso si ferma tra un passaggio e l’altro. L’inbox offre allora **Aumenta limite**. Un loop che aspetta solo il limite giornaliero riprende da solo il giorno dopo.

Il limite per esecuzione viene controllato prima di ogni passaggio di IA, quindi un singolo passaggio molto costoso può comunque superarlo. **Proiezione a fine mese** ed **E se: calcolarlo con un altro modello** sono stime. Con un abbonamento il pannello mostra turni e limiti del piano invece dei dollari.

## Controlla i limiti del tuo provider

I limiti del provider sono separati e conta tutto ciò che usi su quell’account, anche fuori da Specrails. La barra di stato e **Impostazioni ▸ Utilizzo abbonamenti** mostrano ogni finestra di utilizzo e quando si azzera. Vedi i [provider di IA](../integrations/1-ai-providers.md).
