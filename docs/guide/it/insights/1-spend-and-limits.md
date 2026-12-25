# Vedere quanto spendi

Le Statistiche mostrano dove va la tua spesa in IA e ti permettono di fissarle dei limiti.

## Leggere la pagina Statistiche

La pagina **Statistiche** di un progetto conta ogni chiamata all’IA in quel progetto: la costruzione delle Spec (l’agente, Auto Check e il revisore), le missioni legate al progetto e le spiegazioni del codice. Le missioni senza progetto vengono contate solo nella vista di tutti i progetti.

Dall’alto in basso trovi:

- **Spesa**: il totale del periodo, confrontato con quello precedente.
- **Dove sono finiti i soldi** e **Timeline giornaliera**.
- **Per provider** e **Modelli**.
- **Limiti di spesa**.
- **Top Spec**: le più costose.
- **Tutte le invocazioni**: ogni chiamata all’IA, una per riga.

Filtra per periodo, categoria e motore in alto. Il menu di esportazione scarica un riepilogo o tutte le righe, in CSV o JSON, con gli stessi filtri. Quanto ha speso una Spec compare anche nel suo pannello, rispetto al suo limite. Per tutti i progetti insieme, scegli **Statistiche di tutti i progetti** nella barra del titolo.

Con dei progetti in un profilo nel cloud, puoi vedere anche [quanto hanno speso tutti i tuoi computer](../cloud/2-several-computers.md#spending).

Un importo non disponibile non è una chiamata gratuita. Il costo stimato (motori che non lo riportano) è segnalato come tale, e quando tutti i motori sono su un piano in abbonamento il totale è una stima di quanto costerebbe a consumo, non denaro addebitato. Gli abbonamenti dei provider e gli addebiti di strumenti esterni sono separati dai registri di Specrails.

## Fissare limiti di spesa {#daily-budget}

Apri le **Statistiche** di un progetto e vai a **Limiti di spesa**. Fissa limiti **giornalieri, settimanali e mensili** per questo progetto e per l’intera app. Seguono la tua ora locale. Lascia una casella vuota per non avere limite. Si applica il più basso tra il limite del progetto e quello dell’intera app. Anche **Impostazioni ▸ Avanzate** mostra il limite giornaliero dell’intera app.

I limiti contano su [ogni computer separatamente](../cloud/2-several-computers.md#spending), anche per un progetto in un profilo nel cloud.

Mentre un limite è esaurito:

- Le Spec costruite da sole aspettano, e ripartono da sole quando il limite si azzera o lo aumenti.
- Lanciare una Spec da sola viene rifiutato.
- Costruire dal vivo continua: ci sei tu a guardare.

Da gestire mostra il limite raggiunto con **Aumenta limite**.

Ogni Spec ha anche un proprio limite di tempo e di spesa, fissato quando la lanci. Vedi [regole e limiti](../building/2-rules-and-limits.md).

**Proiezione a fine mese** ed **E se: calcolarlo con un altro modello** sono stime. Con un piano in abbonamento il pannello mostra turni e limiti del piano invece di dollari.

## Controllare i limiti del tuo provider

I limiti del tuo provider sono separati, e conta tutto ciò che usi su quell’account, anche fuori da Specrails. La barra di stato e **Impostazioni ▸ Utilizzo abbonamenti** mostrano ogni finestra di utilizzo e quando si azzera. Una Spec costruita da sola che ne raggiunge uno si mette in pausa e riprende quando si azzera. Vedi [provider di IA](../integrations/1-ai-providers.md).
