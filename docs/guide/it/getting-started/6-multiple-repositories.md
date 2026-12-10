# Un progetto, più repository

Usa un’unica spec condivisa quando una funzionalità attraversa più repository, per esempio un endpoint API e il client che lo usa.

## Definisci i confini

Aggiungi i repository allo stesso progetto in **Impostazioni del progetto ▸ Generale ▸ Repository e cartelle**, dai loro un nome e scegli il branch di integrazione di ciascuno, per esempio `staging`. I nuovi rail e le nuove missioni partono da lì, e **Integra in locale** unisce in quel branch. Per pubblicare anche il risultato, modifica un repository e attiva **Esegui il push dopo l’integrazione locale**. Nella spec, seleziona i repository interessati sotto **Repository di questa spec**. Una spec senza selezione usa il repository principale. Un lancio può aggiungere ambito ma non può escludere un repository richiesto dalle sue spec.

I worktree Git vengono preparati per i repository selezionati prima che inizi l’esecuzione coordinata. Ogni riferimento a un file e ogni consegna mantiene l’identità del proprio repository. Nelle esecuzioni multi-repository, i passaggi shell personalizzati devono indicare esplicitamente un repository.

## Accetta l’intera modifica

La scheda della consegna ha una sezione per ogni repository. Rivedi e integra ciascuno separatamente. La spec condivisa termina solo dopo che ogni consegna richiesta è stata accettata, compreso un esito esplicito senza modifiche. Un’integrazione riuscita resta registrata anche se un altro repository fallisce; risolvi e riprova la parte rimasta.

Git non può rendere atomica una transazione tra repository separati. Non dare per scontato che un repository verde significhi che l’intera funzionalità è consegnata.

Modificare o scollegare un membro è bloccato finché spec o lavoro attivo vi fanno riferimento. Scollegare non elimina mai i file locali. Vedi le [decisioni sulla consegna](../missions/3-review-and-delivery.md).

## Con Intent

Anche un [Intent](../missions/6-intent-mode.md) può lavorare su più repository, ciascuno nel proprio worktree sullo stesso branch. L’affidamento consegna una pull request per repository. Ogni descrizione ha un blocco “Part of a multi-repository change” che elenca i repository fratelli con i link alle loro pull request e “Merge after: …”. Unire o pubblicare un repository prima di quelli da cui dipende viene rifiutato con **Prima unisci le pull request da cui dipende**; puoi comunque forzarlo dopo aver confermato, con **Procedi comunque**.
