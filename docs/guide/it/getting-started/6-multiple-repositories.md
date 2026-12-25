# Un progetto, più repository

Usa una sola Spec quando una modifica attraversa i confini tra repository, per esempio un endpoint di API e il client che lo usa.

## Definire i confini

Aggiungi i repository allo stesso progetto in **Impostazioni del progetto ▸ Generale ▸ Repository e cartelle**, dai loro un nome e scegli il branch di integrazione di ciascuno, per esempio `staging`. I branch di una Spec partono da lì, e le sue pull request vanno lì.

## Dire dove va la modifica

In un progetto con più repository, un Intent dice quali modifica, e l’agente può aggiungerne un altro quando gli serve. Controllali prima di salvare la Spec. Lo stesso percorso in due repository non è lo stesso file.

## Costruire e consegnare

Quando la Spec viene costruita, ogni repository ha la propria copia, tutte con lo stesso nome di branch. La verifica esegue i controlli propri di ogni repository. La consegna apre una pull request per repository. Vedi [copie di lavoro e porte](../building/5-checkouts-and-ports.md).

Git non può rendere repository separati un’unica modifica atomica. Unisci le pull request nell’ordine in cui dipendono l’una dall’altra, e non dare per scontato che un repository verde significhi che l’intera modifica è integrata.

Scollegare un repository dal progetto non elimina mai i suoi file locali.
