# La policy di sicurezza degli agenti

Gli agenti che costruiscono una Spec, e gli agenti nelle missioni, lavorano senza chiederti conferma prima di ogni comando. Alcune azioni sono troppo rischiose per lasciarle a loro, quindi Specrails controlla ogni chiamata a uno strumento fatta da un agente Claude rispetto a un breve elenco di divieti, prima che venga eseguita.

## Cosa viene bloccato

| Bloccato | Perché |
| --- | --- |
| Push forzato (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Riscrive la cronologia condivisa |
| Push sul branch di integrazione | Il lavoro ci arriva solo tramite una pull request unita da una persona |
| Eliminare un branch remoto, oppure branch protetti e branch diversi da quello della Spec | I branch appartengono alla loro Spec |
| `git reset --hard` fuori dal branch della Spec | Può distruggere il lavoro di qualcun altro |
| Fare il merge di una pull request | Sei tu a decidere cosa viene unito |
| Eliminazioni ricorsive fuori dal checkout e dalle cartelle temporanee della Spec, o con una destinazione che non si può conoscere | Si possono cancellare solo i file della Spec stessa |
| Leggere o scrivere credenziali come `~/.ssh`, `~/.aws`, i portachiavi e l’archivio dei segreti di Specrails | Gli agenti non hanno mai bisogno delle tue chiavi |
| Modificare i file della policy stessa | Così un agente non può disattivarla |

Tutto il resto viene eseguito come prima.

## Cosa vedi

L’agente riceve il motivo e prosegue senza quell’azione, oppure spiega di cosa ha bisogno. La conversazione mostra una riga **Bloccato dalla policy di Specrails** con la regola e il motivo, e il registro delle azioni degli agenti annota ogni rifiuto (vedi [diagnosticare un problema con delle prove](../settings/3-telemetry-and-diagnostics.md)).

## Dove si applica

- Gli agenti che costruiscono una Spec, ognuno nel proprio checkout, e le missioni.
- Solo agenti Claude. Con gli altri provider, Specrails vede il comando mentre viene eseguito e ferma il lavoro; il branch e la consegna li fa sempre Specrails, non l’agente.
- macOS e Linux; la policy non è ancora installata su Windows.

È un parapetto, non una sandbox: ferma i comandi distruttivi più comuni, ma non rende sicuro un agente ostile. Se il controllo stesso fallisce, una chiamata che somiglia a una voce dell’elenco viene comunque bloccata; le altre chiamate procedono. Continua a leggere la [consegna](3-verification-review-and-delivery.md) prima di unirla. Le [regole di un rail](2-rules-and-limits.md) aggiungono i propri limiti in più.
