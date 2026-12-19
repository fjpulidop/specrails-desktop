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

I controlli del progetto sono i comandi in **Impostazioni progetto ▸ Comandi di verifica**. Se non ce ne sono, Specrails usa i controlli che trova nel repository, e altrimenti quelli che propone l’agente; la consegna lo dice. Vedi [i controlli e le regole del tuo progetto](../settings/7-existing-projects.md).

## Revisione

La revisione avviene solo su un contenuto che supera i suoi controlli. Un altro agente, che non può modificare nulla, legge la Spec con i suoi emendamenti e decisioni, il diff, la verifica e la prova di ogni criterio. Usa il modello che il progetto sceglie per le revisioni; per impostazione predefinita, il provider e il modello della conversazione che costruisce la Spec.

Risponde con rilievi (`R1`, `R2`…), ognuno legato a un criterio, a un vincolo, a qualcosa che nessuno ha chiesto o a un difetto, e ognuno segnato come **Blocca** o **Nota**. Controlla anche che ogni prova dimostri davvero il suo criterio, che nessun emendamento abbassi ciò che è stato chiesto, e cosa la modifica ha toccato fuori dalla Spec, per esempio test esistenti che ha modificato o rimosso.

C’è una revisione completa, poi fino a due giri di revisione che guardano solo ciò che è cambiato e i rilievi precedenti. Le note non bloccano mai la consegna; finiscono nella pull request. Se le revisioni si esauriscono e un rilievo blocca ancora:

- **Dal vivo**, scegli tu: **Consegna con i rilievi in vista**, oppure continua a lavorare con l’agente.
- **Da sola**, il rail consegna la bozza con i rilievi elencati in cima.

## Consegna

La consegna fa il commit solo del lavoro (nessuno dei file propri di Specrails), il push del branch della Spec e apre una pull request in bozza in ogni repository. Specrails scrive la descrizione a partire dalla Spec: ogni criterio con la sua prova, decisioni, emendamenti, correzioni fuori dalla Spec, ciò che falliva già, ciò che è passato solo al secondo tentativo e ciò che resta da guardare a te.

- Un repository senza remoto viene consegnato sul suo branch locale, e la Spec dice quale.
- Consegnare di nuovo dopo altro lavoro aggiunge commit alla stessa pull request. La cronologia non viene mai riscritta.
- Dopo una consegna costruita da sola, il rail sorveglia i controlli della pull request e li corregge, o corregge un conflitto con il branch di base, entro lo stesso limite. Quando i controlli passano, il rail è finito.

Specrails non unisce mai una pull request: lo fai tu o i tuoi revisori. Quando viene unita, la Spec si chiude da sola. **Ritira la consegna** chiude la pull request; il lavoro resta e la Spec aspetta, ferma, di essere ripresa.
