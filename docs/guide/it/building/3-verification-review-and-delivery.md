# Verifica, revisione e consegna

Una Spec è fatta quando Specrails accetta la sua consegna, non quando lo dice l’agente. La consegna passa per lo stesso cancello, dal vivo o da sola, e si ferma al primo passo che non riesce, dicendo esattamente cosa manca.

1. **Ogni criterio ha la sua prova**, oppure una nota quando sta a te giudicarlo.
2. **Una verifica completa** del contenuto attuale passa, senza nuovi fallimenti.
3. **Una revisione indipendente** rispetto alla Spec la approva.
4. **Una consegna pulita**: Specrails fa il commit del lavoro, il push del branch e apre una pull request in bozza.

## La prova di ogni criterio

Per ogni criterio l’agente registra come viene dimostrato:

- **Un test**: il comando che lo esegue. Deve passare quando viene registrato, e di nuovo sul contenuto finale.
- **Una prova**: un comando il cui output lo mostra, oppure una cattura. Specrails conserva l’output fuori dal tuo repository.
- **Una nota**, per un criterio a tuo giudizio: dove guardare e cosa dovresti vedere. La consegna la elenca per te.

Quale test dimostra quale criterio è conservato nella Spec, non nel tuo codice: i tuoi test non portano nomi di Specrails.

## Verifica

La verifica esegue i controlli del progetto, più la prova di ogni criterio, sul contenuto così com’è. Ogni fallimento arriva classificato, così puoi distinguere ciò che la modifica ha rotto da ciò che era già rotto:

| Classe | Cosa significa | Blocca la consegna? |
| --- | --- | --- |
| Un fallimento di questa modifica | La modifica l’ha rotto | Sì |
| Falliva già prima | Fallisce allo stesso modo sul codice di partenza | No; viene segnalato |
| Passato al secondo tentativo | È fallito, poi è passato rieseguendolo | No; viene segnalato |
| Non è riuscito a partire su questa macchina | Manca qualcosa su questo computer | Sì; l’agente sistema la macchina |

Il contenuto che non è cambiato dall’ultima verifica non viene verificato di nuovo: vale l’ultimo risultato. **Ultima verifica** nel pannello della Spec dice se descrive ancora il contenuto così com’è adesso.

I controlli del progetto sono i comandi in **Impostazioni del progetto ▸ Comandi di verifica**. Se non ce ne sono, Specrails usa i controlli che trova nel repository, e altrimenti quelli che propone l’agente; la consegna lo dice. Vedi [i controlli e le regole del tuo progetto](../settings/7-existing-projects.md).

## Revisione

Un altro agente, che non può modificare nulla, legge la Spec con i suoi emendamenti e decisioni, il diff e la prova di ogni criterio. Può cominciare appena il lavoro e i suoi test sono scritti, mentre chi l’ha costruito lo sta ancora provando; anche ciò che cambia dopo viene letto, e non si consegna nulla se quello stesso contenuto non supera i suoi controlli. Usa il modello che il progetto sceglie per le revisioni; per impostazione predefinita, il provider e il modello della conversazione che costruisce la Spec.

Risponde con rilievi (`R1`, `R2`…), ognuno legato a un criterio, a un vincolo, a qualcosa che nessuno ha chiesto o a un difetto, e ognuno segnato come **Blocca** o **Nota**. Bloccano due cose: una Spec non rispettata e ciò che danneggerebbe chi usa il risultato, anche se nessun criterio ne parla (un importo sbagliato, un ordine fatto due volte, qualcosa che va perso o che vede chi non dovrebbe, un vicolo cieco, qualcosa di inventato sul mondo reale). Controlla anche che ogni prova dimostri davvero il suo criterio, che nessun emendamento abbassi ciò che è stato chiesto, e cosa la modifica ha toccato fuori dalla Spec, per esempio test esistenti che ha modificato o rimosso.

C’è una revisione completa, poi fino a due giri di revisione che guardano solo ciò che è cambiato e i rilievi precedenti. Una nota non blocca mai. L’agente sistema prima di consegnare quelle che si risolvono in un minuto, anche quando costruisce da solo; le altre finiscono nella pull request, con il motivo se ne ha lasciata una com’era. Se le revisioni si esauriscono e un rilievo blocca ancora:

- **Dal vivo**, scegli tu: **Consegna con i rilievi in vista**, oppure continua a lavorare con l’agente.
- **Da sola**, il rail consegna la bozza con i rilievi elencati in cima.

## Consegna

La consegna fa il commit solo del lavoro (nessuno dei file propri di Specrails), il push del branch della Spec e apre una pull request in bozza in ogni repository. Specrails scrive la descrizione a partire dalla Spec: ogni criterio con la sua prova, decisioni, emendamenti, correzioni fuori dalla Spec, ciò che falliva già, ciò che è passato solo al secondo tentativo e ciò che resta da guardare a te.

- L’agente non inventa nulla sul mondo reale in ciò che qualcuno leggerà. Un indirizzo, un numero di telefono, un prezzo o un testo legale che nessuno ha dato resta vuoto; la pull request lo dice in cima, e si legge anche accanto al pulsante **Unisci**. Di’ all’agente che cos’è, oppure scrivilo tu e premi **È già inserito**.
- Un repository senza remoto viene consegnato sul suo branch locale, e la Spec dice quale.
- In un repository che non è su GitHub si fa il push del branch, ed è quella la consegna: non c’è nessuna pull request.
- Consegnare di nuovo dopo altro lavoro aggiunge commit alla stessa pull request. La cronologia non viene mai riscritta.
- Quando l’hai visto e vuoi qualcos’altro, dillo nella conversazione. Entra prima nella Spec, come un criterio con le tue parole, e poi viene costruito, verificato e consegnato nella stessa pull request.
- Se si lavora dopo una consegna dal vivo, la Spec mostra **Consegna di nuovo**. Ogni consegna apre un altro giro di revisione che guarda ciò che è stato corretto, così un rilievo risolto si chiude invece di uscire aperto.
- Dopo una consegna costruita da sola, il rail sorveglia i controlli della pull request e li corregge, o corregge un conflitto con il branch di base, entro lo stesso limite. Quando i controlli passano, il rail è finito.

## Unione {#merging}

Una volta consegnata, il pannello della Spec dice se GitHub accetta adesso la sua pull request, e offre **Unisci**. L’agente non unisce mai: lo fai tu, da qui o su GitHub.

- **Unisci** è attivo solo quando ogni pull request della Spec si può unire: i suoi controlli passano, si unisce senza conflitti e il repository non chiede nient’altro.
- Dopo la tua conferma, Specrails unisce esattamente il commit i cui controlli sono passati (se nel frattempo è stato fatto un altro push, GitHub rifiuta), se è una bozza prima la segna come pronta, e usa un commit di merge dove il repository lo consente. Il branch viene mantenuto o eliminato come dice il repository. La Spec si chiude subito.
- Finché non si può ancora unire, la riga dice perché e rilegge GitHub ogni mezzo minuto.
- Ciò che il suo agente può sistemare, il pulsante glielo chiede, nella missione stessa della Spec: **Risolvi i conflitti** (il branch di base è andato avanti), **Sistema i controlli** (un controllo fallisce) o **Aggiorna** (il repository lo chiede prima dell’unione). L’agente integra il branch di base con un merge, mai con un rebase, sistema il problema e consegna di nuovo nella stessa pull request; premere il pulsante è il tuo sì a quella consegna. Finché la pull request non cambia, la riga dice che l’agente ci sta lavorando.
- Un’approvazione che il repository richiede, o un’altra delle sue regole, spetta a una persona: la riga lo dice, senza pulsante.

Un repository senza remoto non ha una pull request: **Unisci** porta il branch consegnato in quello da cui è partito, qui, sul tuo computer. Entra così com’è stato consegnato, e non si pubblica nulla.

- Quello che hai senza commit resta com’è. Se hai modifiche negli stessi file, o un merge a metà, non si tocca nulla e la riga lo dice.
- Quando prima c’è qualcosa da risolvere, la riga ha anche il comando per unirlo da te. Anche un branch che unisci a mano chiude la sua Spec, qualche minuto dopo.

Anche una pull request unita su GitHub chiude la sua Spec, qualche minuto dopo. **Ritira la consegna** chiude la pull request; il lavoro resta e la Spec aspetta, ferma, di essere ripresa.

Una pull request chiusa su GitHub senza essere unita ferma le sue Spec qualche minuto dopo (**Pull request chiusa**): rilanciale per una nuova pull request, oppure scartale.
