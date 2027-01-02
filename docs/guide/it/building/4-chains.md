# Le catene

Una catena è un insieme di Spec salvate, in ordine, lanciate insieme. Vengono costruite una dopo l’altra su un solo branch e finiscono in una sola pull request, con una sezione per ogni Spec.

## Creare una catena

- **Da un piano.** In una missione, l’agente può presentare più Intent in ordine. **Costruisci il piano** li accetta tutti e comincia dal primo, in quella missione, con te; gli altri seguono come una catena. **Lascia che si costruisca da solo** li costruisce tutti su un rail, e **Salva e basta** lascia la catena pronta da lanciare.
- **A mano.** Su una Spec salvata, scegli **Aggiungi a una catena…**, poi scegli una **Catena** o una **Nuova catena** con il suo nome.

Le catene compaiono sopra i [rail](1-live-or-alone.md#rails-list), ognuna come scheda: le sue Spec in ordine, quante sono finite e a che punto è (**Salvata**, **Al lavoro**, **In attesa dei suoi controlli**, **Serve la tua risposta**, **Una Spec si è fermata**, **In pausa** o **Finita**). Ogni Spec mostra il suo posto, per esempio **2/3**, e quella in attesa dice **Aspetta #12**. Una Spec su un rail mostra nella sua riga ciò che mostra l’elenco dei rail (a che punto è il suo rail, l’ultima riga del supervisore, tempo e spesa), e non viene elencata di nuovo sotto.

Sulla scheda puoi usare **Rinomina**, **Sposta su** o **Sposta giù** per una Spec, **Togli dalla catena** per una Spec, oppure **Sciogli** la catena: le sue Spec restano come sono, ognuna per conto suo.

## Lanciarla

**Costruisci il piano…** apre un unico foglio con chi costruisce le sue Spec e le regole di ogni Spec non ancora iniziata. **Chi costruisce le sue Spec** parte dall’agente della missione che ha pianificato la catena (il suo provider, il suo modello e il suo sforzo), oppure da quello del progetto per una catena creata a mano; cambialo come faresti per una missione. Non c’è un limite per l’intera catena: ogni Spec ha il proprio. Poi:

- Ogni Spec viene costruita da sola da un nuovo agente che riceve solo quella Spec, nella propria conversazione.
- La successiva parte quando quella prima è stata consegnata e i suoi controlli passano (o non ne ha). Non aspetta che tu unisca.
- Tutte condividono la stessa copia e lo stesso branch, quindi nulla viene reinstallato tra l’una e l’altra. Tutto ciò che una Spec ha lasciato senza commit viene messo da parte su un branch suo prima che parta la successiva.
- Ogni Spec passa il proprio cancello: le sue prove, una verifica di tutto e una revisione di ciò che ha cambiato.
- Un solo computer costruisce l’intera catena. Per un progetto in un profilo nel cloud, [scegli quale](../cloud/3-ask-another-computer.md#where).

Una catena mantiene il suo ordine. Avviare singolarmente la sua prima Spec, dal vivo o su un rail, mette in moto anche la catena: le Spec successive seguono sullo stesso branch. Una Spec più avanti nella catena dice dopo quale viene, invece di offrire di avviarla, e una volta che la catena è in corso è la catena stessa ad avviare ogni Spec.

## Quando qualcosa si mette di mezzo

- **Una Spec si ferma**: quelle dietro aspettano; una catena non ne salta mai una. Riprendila o rilanciala; una volta consegnata, la catena va avanti da sola. Scartala e il suo lavoro viene messo da parte su un branch suo; la catena prosegue da dov’era.
- **Serve la tua risposta**: la Spec successiva è ancora un Intent, perché hai detto di sì al piano prima di rispondere a ciò che chiede. Rispondi sulla sua scheda e la catena va avanti.
- **Una Spec aspetta** qualcosa che torna, come la connessione: la catena dice **In pausa** e [perché](1-live-or-alone.md#waits), e va avanti con lei da sola.
- **Metti in pausa** impedisce che partano nuove Spec. Quella già al lavoro continua. **Lancia di nuovo** riprende la catena.
- Scrivere nella conversazione della Spec in costruzione la porta dal vivo, come sempre; la catena la aspetta.

## Unirla

La missione in cui il piano è stato definito dice come procede e quando è finito: sopra la casella del messaggio, con ciò che resta da unire. Compare anche in [Da gestire](../getting-started/7-the-inbox.md), una volta.

Quando tutte le Spec sono finite, la scheda offre **Unisci** per la pull request che condividono, o per il loro branch se il repository non ha un remoto, e lo stesso fa il pannello di ciascuna delle sue Spec: vedi [l’unione](3-verification-review-and-delivery.md#merging). Fino ad allora, una Spec della catena già consegnata dice che viene unita con la sua catena. A unione fatta, tutte le sue Spec si chiudono.

Se la pull request della catena viene chiusa senza essere unita, la catena si ferma (**Fermata · Pull request chiusa**): **Rilancia la catena** ricostruisce le sue Spec, in ordine, in una nuova pull request, e **Scarta la catena** la abbandona e la sposta in **Archiviati**.
