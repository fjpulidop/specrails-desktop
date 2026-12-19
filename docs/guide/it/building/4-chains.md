# Le catene

Una catena è un insieme di Spec salvate, in ordine, lanciate insieme. Vengono costruite una dopo l’altra su un solo branch e finiscono in una sola pull request, con una sezione per ogni Spec.

## Creare una catena

- **Da un piano.** In una missione, l’agente può presentare più Intent in ordine. Una volta salvati tutti, il piano è pronto da lanciare come catena.
- **A mano.** Su una Spec salvata, scegli **Aggiungi a una catena…**, poi scegli una **Catena** o una **Nuova catena** con il suo nome.

Le catene compaiono sopra i [rail](1-live-or-alone.md#rails-list), ognuna come scheda: le sue Spec in ordine, quante sono finite e a che punto è (**Pronta al lancio**, **Al lavoro**, **In attesa dei suoi controlli**, **Una Spec si è fermata**, **In pausa** o **Finita**). Ogni Spec mostra il suo posto, per esempio **2/3**, e quella in attesa dice **Aspetta #12**.

Sulla scheda puoi usare **Rinomina**, **Sposta su** o **Sposta giù** per una Spec, **Togli dalla catena** per una Spec, oppure **Sciogli** la catena: le sue Spec restano come sono, ognuna per conto suo.

## Lanciarla

**Lancia…** apre un unico foglio con le regole di ogni Spec non ancora iniziata. Non c’è un limite per l’intera catena: ogni Spec ha il proprio. Poi:

- Ogni Spec viene costruita da sola da un nuovo agente che riceve solo quella Spec, nella propria conversazione.
- La successiva parte quando quella prima è stata consegnata e i suoi controlli passano (o non ne ha). Non aspetta che tu unisca.
- Tutte condividono lo stesso checkout e lo stesso branch, quindi nulla viene reinstallato tra l’una e l’altra. Tutto ciò che una Spec ha lasciato senza commit viene messo da parte su un branch suo prima che parta la successiva.
- Ogni Spec passa il proprio cancello: le sue prove, una verifica di tutto e una revisione di ciò che ha cambiato.

## Quando qualcosa si mette di mezzo

- **Una Spec si ferma**: quelle dietro aspettano; una catena non ne salta mai una. Riprendila o rilanciala; una volta consegnata, la catena va avanti da sola. Scartala e il suo lavoro viene messo da parte su un branch suo; la catena prosegue da dov’era.
- **Metti in pausa** impedisce che partano nuove Spec. Quella già al lavoro continua. **Lancia di nuovo** riprende la catena.
- Scrivere nella conversazione della Spec in costruzione la porta dal vivo, come sempre; la catena la aspetta.

Le Spec della catena si chiudono da sole quando la sua pull request viene unita.
