# Costruire una Spec dal vivo o da sola

Un agente costruisce una Spec, dall’inizio alla consegna, nella conversazione della Spec stessa. Lavora nella propria copia del codice, sul proprio branch, mai nella cartella del tuo progetto. Può leggere, pianificare, scrivere codice, eseguire il progetto e i suoi test, e usare sub-agenti. Ciò che cambia è se ci sei tu.

## Dal vivo

Scegli **Costruisci ora**, sull’Intent o su una Spec salvata. Resti nella conversazione (il pannello dice **Con te**) e l’agente ti chiede prima di:

- emendare un criterio,
- correggere qualcosa fuori dalla Spec,
- aprire la pull request: quando tutto passa, **Tutto passa. La consegno?** aspetta il tuo **Consegna**.

Ti chiede chiarimenti sui dubbi che cambierebbero il risultato. Ciò che chiedi strada facendo entra nella Spec con le tue parole, e si verifica come il resto. Per impostazione predefinita non c’è nessun limite di tempo né di spesa: stai guardando tu.

## Da sola, su un rail

Scegli **Lascia che si costruisca da solo**. Un Intent va dritto su un rail con le regole del progetto; **Limiti…** te le mostra prima. Su una Spec salvata, **Lascia che si costruisca da sola…** apre la finestra: il **limite** della Spec (il tempo massimo per cui l’agente può lavorare e il massimo che può spendere) e le altre regole in **Altre regole**. **Lancia** la avvia (il pannello dice **Su un rail**).

Se hai più di un computer e il progetto è in un profilo nel cloud, la finestra ha anche **Dove**: questo computer o [un altro dei tuoi](../cloud/3-ask-another-computer.md#where).

Non c’è nessuno, quindi l’agente non chiede: decide e annota perché, corregge tutto ciò che si frappone tra lui e la consegna, e consegna da solo. Un **supervisore** lo fa andare avanti entro le [regole](2-rules-and-limits.md) della Spec:

- Un turno che finisce senza consegna: dice all’agente di proseguire.
- Gran parte del limite consumata: dice all’agente di arrivare a una consegna.
- Lo stesso errore più e più volte: prima un avviso per cambiare approccio, poi uno stop.
- L’agente non può proprio lavorare (il provider ti chiede di accedere, o il suo programma non parte): si ferma dopo due o tre tentativi, e la Spec ti dice perché.
- Il limite di utilizzo del provider, una connessione persa o un [limite di spesa](../insights/1-spend-and-limits.md#daily-budget) esaurito: aspetta e riprende. Il tempo di attesa non conta.
- L’app si riavvia: il rail riprende.
- Dopo la consegna, i controlli della pull request falliscono o non si unisce più senza conflitti: sveglia l’agente perché li corregga.

**Cosa ha fatto il supervisore** nel pannello della Spec elenca ognuna di queste cose, una riga ciascuna.

Un numero limitato di rail lavora contemporaneamente; gli altri mostrano **In attesa di iniziare** finché non si libera un posto.

## Passare dall’uno all’altro

- **Da dal vivo a da sola**: **Lascialo proseguire da solo…**. Stessa conversazione, stessa copia; l’agente prosegue senza chiedere.
- **Da da sola a dal vivo**: scrivi nella sua conversazione, oppure scegli **Lavora con lui dal vivo**. Il supervisore smette di spingere e l’agente ti risponde.

## Quando un rail si ferma

Una Spec costruita da sola si ferma solo quando una regola la ferma, o quando le serve qualcosa che ha solo una persona (una chiave, un account, un permesso). Si ferma in modo pulito: l’agente annota dov’è arrivato, il lavoro resta nella sua copia e la Spec dice **Fermata da** e la regola. Da gestire la mostra, con tre scelte:

- **Riprendila dal vivo**: prosegui con l’agente nella conversazione.
- **Rilancia con più margine…**: dalle ciò che le mancava, per esempio un limite più alto, e lanciala di nuovo. Riprende da dove si era fermata: stesso lavoro, stesse decisioni e stessi rilievi.
- **Scarta**: metti da parte la Spec. Il suo lavoro resta e si può ripristinare.

## L’elenco dei rail {#rails-list}

**Rails** elenca ogni Spec che l’agente costruisce da solo: nella metà destra del Board e nel pannello laterale di una missione. Ogni riga mostra il suo stato (**In attesa di iniziare**, **Al lavoro da sola**, **In consegna**, **Monitoraggio dei controlli**, in pausa per un limite di utilizzo, per la connessione o per un limite di spesa, **Consegnata** o **Fermata**), il tempo e la spesa rispetto al suo limite, e l’ultima riga del supervisore. Fai clic su una riga per aprirne la conversazione. Una Spec di una catena compare invece nella scheda della sua catena, con le stesse informazioni.
L’elenco ha due schede. **Attivi** mostra ciò che è in corso, ti aspetta o è ancora da unire, e i piani non ancora lanciati. **Archiviati** mostra ciò che è completato o annullato, dal più recente: fai clic su una catena per vedere le sue Spec. Tutto passa da una all’altra da sé.


Quando un rail consegna o si ferma, o chiede di emendare un criterio, ricevi una notifica sul desktop, e sul telefono mentre Companion è aperto.

Con Companion chiuso, il telefono può avvisarti [tramite il cloud](../cloud/4-phone-and-notices.md#notices).
