# Esaminare un’esecuzione prima di riprovare

Apri un’esecuzione da **Job**, da un rail o da una missione per vedere cosa sta facendo, cosa chiede a te e perché si è fermata.

## Cosa mostra la pagina

La riga in alto mostra lo stato, il tempo e il passaggio corrente. Sotto ci sono le schede:

- **Cause dell’errore**, se l’esecuzione è fallita. Dice **Continua** se l’hai fermata tu.
- **Grafo di esecuzione**: il percorso seguito dall’esecuzione. Scegli un passaggio per vedere i suoi tentativi; **Solo il percorso seguito** nasconde il resto.
- **Dettaglio del log**: ogni passaggio con il suo output. Le viste **Passi**, **Racconto** e **Registro** ne mostrano di più o di meno. Scorri in alto per leggere e usa **Riprendi a seguire** per tornare al passaggio in corso.

Un job semplice ha una sola scheda **Registro** al posto del grafo. Accanto alle schede, **Dettagli** mostra costo, turni e token. Il costo è il valore reale del provider, quindi può comparire solo alla fine.

La pagina di un’esecuzione conclusa separa **Implementazione**, **Validazione**, **Archiviazione** e **Consegna**. Un’esecuzione può finire senza che la sua spec sia soddisfatta, quindi guarda **Validazione** e non solo se l’esecuzione è riuscita.

## Guidare un’esecuzione

- **Pausa** si ferma dopo il passaggio corrente; **Riprendi** continua la stessa esecuzione. Alcune esecuzioni non possono andare in pausa.
- **Ferma esecuzione** la termina. Il lavoro viene conservato e puoi continuarla più tardi.
- Se l’esecuzione accetta istruzioni, scrivine una sotto il log. L’agente la legge al turno successivo.

Se l’esecuzione ti chiede qualcosa, la domanda compare sopra quel campo, e anche nell’inbox e nella missione. Scegli un’opzione o scrivi la tua risposta. Può riguardare un [controllo che fallisce o una modifica che nessuno ha richiesto](../missions/3-review-and-delivery.md#run-questions).

Scegli l’effort di ragionamento prima di lanciare, sulla scheda di lancio della missione o sul rail, quando il loop e il motore lo consentono.

## Quando un’esecuzione fallisce

**Cause dell’errore** dice cosa è successo e dove, per esempio test falliti, un limite di utilizzo, uno strumento mancante, una porta in uso, attività incomplete o un timeout. Se i registri non lo dicono, mostra **Causa sconosciuta**. Sotto ci sono le strade che possono funzionare, ognuna con ciò che fa:

| Azione | Cosa fa |
| --- | --- |
| **Continua** | Conserva tutto il lavoro e riparte dal passaggio fallito |
| **Prosegui alla revisione** | La manda in revisione, con ciò che resta come controlli da fare per te |
| **Modifica la spec e rilancia** | Apre la spec; rilanciala dopo averla cambiata |
| **Sistema l'ambiente** | Mostra di cosa ha bisogno il tuo computer e il comando da eseguire |
| **Ricomincia da capo** | Riesegue dall’inizio, senza il lavoro di questo tentativo. Si trova nel menu **⋯** |

Una **porta in uso** non è un errore della modifica: ferma l’altro processo ed esegui di nuovo.

Sotto la scheda, **Analisi IA** legge il log e spiega la causa, citando le righe che ha usato. Può suggerire scelte sotto **Scegli come proseguire**; cliccane una, oppure scrivi la tua con **Altra istruzione…**. È l’opinione di un’IA, quindi controlla le righe che cita.

Se un’esecuzione si ferma nello stesso modo più volte, la pagina lo dice. Scegli un’altra strada invece di ripetere la stessa.

## Tentativi

Ogni volta che continui, l’esecuzione diventa un nuovo tentativo dello stesso lavoro. La pagina mostra quale stai guardando e ti lascia aprire gli altri; solo l’ultimo conta come in sospeso.

Quando Specrails sa come risolvere un errore, continua una volta da solo e lo dice. Non lo fa mai per credenziali, limiti di spesa o di utilizzo, né per un’esecuzione che hai fermato tu. Disattivalo in **Impostazioni ▸ Provider di IA ▸ Continua le esecuzioni fallite**.

Per ripetere una parte di un loop, scegli un tentativo concluso nel grafo e **Ripeti da qui**.

## Esecuzioni salvate

Apri **Esecuzioni salvate** nella pagina **Job** per continuare un’esecuzione dopo che l’app si è chiusa o è andata in crash. Se un passaggio è stato interrotto mentre cambiava dei file, guarda prima le sue modifiche e scegli quali passaggi continuare. I passaggi completati non vengono ripetuti.

Le esecuzioni vengono conservate a tempo indeterminato. Per eliminare quelle vecchie, apri **Conservazione della cronologia**, imposta i giorni, salva e usa **Anteprima pulizia** prima di **Elimina cronologia scaduta**. Le esecuzioni attive e le consegne in sospeso non vengono mai eliminate. Il log e i costi del job restano sempre.

## Confrontare e segnalare

In **Job**, **Confronta 2 job** mostra due esecuzioni affiancate. Per segnalare un problema, vedi la [diagnostica](../settings/3-pipeline-telemetry-and-diagnostics.md).
