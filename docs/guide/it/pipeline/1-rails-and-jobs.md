# Scegliere un loop e seguire il suo rail

Un rail è la corsia dove le spec vengono costruite. Il suo loop è il processo che segue, e ogni lancio è un’esecuzione. Una missione può lanciare i rail per te; sul Board li lanci tu.

## Lanciare un rail

1. Trascina una spec su un rail, oppure premi `M` su una scheda in primo piano e scegli il rail.
2. Controlla il motore, il modello e il loop. Se il progetto ha più repository, controlla anche quelli.
3. Premi **Avvia**.

In un repository Git, ogni esecuzione lavora nella propria copia isolata, quindi più rail possono funzionare insieme senza toccare la tua cartella. In una cartella senza Git, l’esecuzione lavora direttamente sui tuoi file e non c’è nessuna pull request.

Le spec sullo stesso rail vengono costruite insieme in un’unica esecuzione. Metti le spec indipendenti su rail separati. **Aggiungi rail** ne crea un altro, e **Lancia tutti** avvia ogni rail pronto dopo la tua conferma.

## Cosa esegue un rail {#rail-loops}

Il loop da scegliere per una spec è **Implement**:

1. Un architetto pianifica la modifica.
2. Uno sviluppatore la costruisce.
3. Specrails esegue i controlli del tuo progetto.
4. Un revisore confronta il risultato con la spec.

Se i controlli o il revisore trovano un problema, un correttore lo sistema e ricontrollano. Quando tutto passa, il lavoro diventa una [consegna](../missions/3-review-and-delivery.md) su cui decidere.

Il selettore elenca anche i tuoi loop, compresi quelli che aggiungi dalla [galleria dei modelli](5-the-loop-builder.md). Se la spec ha un [triage](../specs/1-specs-and-the-backlog.md#triage) e non hai scelto un loop, il rail parte con quello consigliato.

Altri tre loop sono inclusi nell’app ma non si scelgono su un rail:

- **Fix PR CI** ripara una pull request. Parte da **Correggi CI / conflitti** su una consegna, dall’offerta di una missione, oppure da **Esegui su una PR…** in **Loop**.
- **Test in Mobile Device** apre la tua app su un dispositivo. Richiede il plugin Tapflow e parte dopo una consegna o da **Loop**.
- L’[affidamento di Intent](../missions/6-intent-mode.md#intent-hand-off) parte quando premi **Affida**.

## Previsione di tempo e costo {#launch-forecast}

Prima di lanciare, il rail mostra quanto durano di solito esecuzioni come questa e quanto costano, per esempio *Di solito 6–9 min · 2–4 $ per esecuzioni come questa*. Deriva dalle tue esecuzioni concluse in questo progetto con lo stesso motore. Finché non ce ne sono almeno cinque, dice **Cronologia ancora insufficiente**. Il costo compare solo quando il motore fattura a consumo. È una stima, non una fattura.

**Potrebbe fermarsi al budget** significa che questa esecuzione potrebbe raggiungere uno dei tuoi [limiti di spesa](../insights/1-analytics-and-cost-tracking.md#daily-budget). Una volta esaurito un limite, i lanci vengono rifiutati finché non lo alzi o si azzera.

## Perché un’esecuzione aspetta prima di partire

- **Nessuno slot libero.** L’app esegue solo tanti rail insieme quanti ne consentono il tuo computer, il progetto e il provider di IA. L’esecuzione dice cosa aspetta (uno slot libero, la CPU, la memoria o la quota del provider) e parte da sola.
- **Limite di revisione.** In **Impostazioni del progetto ▸ Budget** puoi impostare un **Limite di revisione**: quante consegne possono aspettarti insieme. Quando viene raggiunto, decidi su una prima di lanciare qualcosa di nuovo.
- **Un controllo fallito.** **Lancia tutti** controlla lo spazio libero su disco e se i tuoi motori e GitHub hanno l’accesso effettuato. Sistema un controllo fallito, poi **Controlla di nuovo**.

## Limiti di utilizzo {#usage-limits}

Gli abbonamenti limitano quanto puoi usare in un periodo. Quando un’esecuzione raggiunge quel limite si mette in pausa invece di fallire, e riprende da sola quando il limite si azzera. Puoi anche scegliere:

- **Riprendi ora**.
- **Non riprendere da sola**, per lasciarla in pausa.
- **Continua ora con** un altro provider, quando l’esecuzione lo consente. Il lavoro fatto finora viene conservato.

In una missione, scegli se continuare quando il limite si azzera oppure subito con un altro provider.

## Mettere in pausa o fermare

Su un rail in esecuzione, **Pausa** aspetta che il passaggio corrente finisca e **Riprendi** continua la stessa esecuzione. **Stop** la termina; puoi comunque [continuarla](2-the-job-detail-view.md) più tardi. Le esecuzioni che non possono andare in pausa mostrano solo **Stop**.

## Lavorare su un branch di integrazione {#integration-branch}

Il branch di integrazione è dove si riunisce il tuo lavoro, per esempio `staging`. Il nuovo lavoro parte da lì e **Integra in locale** unisce in esso. Impostalo in **Impostazioni del progetto ▸ Branch**. Se lo lasci vuoto, è il branch predefinito del repository.

Ogni repository può averne uno proprio: **Impostazioni del progetto ▸ Generale**, poi **Modifica** sul repository. Lì puoi anche attivare **Esegui il push dopo l’integrazione locale**, che dopo ogni integrazione locale fa anche il push del branch su `origin`. Non forza mai: se il push viene rifiutato, la consegna lo dice e il tuo lavoro resta su questo computer.
