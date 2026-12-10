# La policy di sicurezza degli agenti

Gli agenti nei rail, nei loop, nelle sessioni Intent e nelle missioni lavorano senza chiederti conferma prima di ogni comando. Alcune azioni sono troppo rischiose per lasciarle a loro, quindi Specrails controlla ogni chiamata a uno strumento fatta da un agente Claude rispetto a un breve elenco di divieti, prima che venga eseguita.

## Cosa viene bloccato

| Bloccato | Perché |
| --- | --- |
| Push forzato (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Riscrive la cronologia condivisa |
| Push sul branch di integrazione | Il lavoro ci arriva solo tramite una pull request unita da una persona |
| Eliminare un branch remoto, oppure branch protetti e branch esterni all’esecuzione | I branch vengono ripuliti con la consegna |
| `git reset --hard` fuori dal branch dell’esecuzione | Può distruggere il lavoro di qualcun altro |
| Fare il merge di una pull request | Sei tu a decidere cosa viene unito |
| Eliminazioni ricorsive fuori dal worktree e dalle cartelle temporanee dell’esecuzione, o con una destinazione che non si può conoscere | Si possono cancellare solo i file dell’esecuzione stessa |
| Leggere o scrivere credenziali come `~/.ssh`, `~/.aws`, i portachiavi e l’archivio dei segreti di Specrails | Gli agenti non hanno mai bisogno delle tue chiavi |
| Modificare i file della policy stessa | Così un agente non può disattivarla |

Tutto il resto viene eseguito come prima.

## Cosa vedi

L’agente riceve il motivo e prosegue senza quell’azione, oppure spiega di cosa ha bisogno. Il log dell’esecuzione o la missione mostra una riga **Bloccato dalla policy di Specrails** con la regola e il motivo, e il registro delle azioni degli agenti annota ogni rifiuto.

## Dove si applica

- Rail isolati, loop e sessioni Intent, ognuno nel proprio worktree, e missioni.
- Solo agenti Claude. Per le esecuzioni Codex, Specrails continua a controllare il branch e la consegna dopo ogni turno.
- macOS e Linux; la policy non è ancora installata su Windows.
- Le esecuzioni che lavorano direttamente nella cartella del progetto invece che in un worktree non sono coperte.

È un parapetto, non una sandbox: ferma i comandi distruttivi più comuni, ma non rende sicuro un agente ostile. Se il controllo stesso fallisce, una chiamata che somiglia a una voce dell’elenco viene comunque bloccata; le altre chiamate procedono. Continua a rivedere la [consegna](../missions/3-review-and-delivery.md) prima di accettarla.
