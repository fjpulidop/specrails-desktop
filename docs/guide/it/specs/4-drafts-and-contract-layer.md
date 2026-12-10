# Bozze, contratti e ambito congelato

Una bozza è una spec su cui stai ancora lavorando. Una volta lanciata una spec, l’esecuzione ne tiene una copia propria, quindi modificare la spec più tardi non cambia il lavoro già in corso.

## Bozze

Scegli **Salva come bozza** in una conversazione [Explore](3-add-spec-explore-mode.md) per conservarla per dopo. La bozza compare sul board con l’etichetta **Bozza** e può non avere ancora una priorità. **Continua a modificare** riapre la conversazione dove l’avevi lasciata. Le bozze non vengono mai eliminate automaticamente.

## Il Contract Layer

Il Contract Layer è un’aggiunta facoltativa che rende una spec più precisa per gli agenti. Ha cinque sezioni:

- **Naming contract**: i nomi esatti da usare.
- **Data shapes**: com’è fatta la struttura dei dati.
- **State machine**: gli stati che la funzionalità attraversa.
- **Invariants**: ciò che deve essere sempre vero.
- **File touch list**: i file che dovrebbe cambiare.

Aiuta di più quando la modifica deve combaciare strettamente con il codice esistente. Una modifica piccola e indipendente non ne ha bisogno.

Per aggiungerlo, attiva **Arricchisci con Contract Layer** in **Affina** quando crei la spec, oppure scegli **Max** o **Desktop** nel [cursore del contesto](3-add-spec-explore-mode.md#context-scope). Se fallisce, un messaggio offre **Riprova**. Nella spec, un blocco **Contract Layer** mostra quante delle cinque sezioni hanno contenuto.

Considera l’elenco dei file una proposta, non un fatto.

## Cambiare una spec già in esecuzione

Modificare la spec cambia le esecuzioni future, non quella in corso. Per correggere il lavoro già fatto, usa **Chiedi modifiche** sulla sua [consegna](../missions/3-review-and-delivery.md) oppure [aggiungi un addendum](1-specs-and-the-backlog.md) alla spec. Per un obiettivo diverso, aggiorna la spec e lanciala di nuovo.
