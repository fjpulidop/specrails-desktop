# Usare i profili

Un profilo salva quale modello usa ogni ruolo degli agenti, così puoi scegliere un insieme di modelli per ogni rail. I profili sono facoltativi: senza un profilo, ogni ruolo usa il suo modello abituale.

## Crea il tuo primo profilo

Apri la [pagina Agenti](1-meet-the-agents.md) e la sua scheda **Profili**. Se non ci sono ancora profili, scegli una delle due opzioni:

- **Migra dagli agenti attuali** crea un profilo chiamato `default` con i tre ruoli e il modello predefinito del tuo provider. Parti da qui.
- **Profilo vuoto** parte da zero.

I profili funzionano con Claude. Codex e i motori locali non li usano.

## Usalo su un rail

Quando un progetto ha un profilo, sui suoi rail compare un selettore del profilo se eseguono Implement con Claude. Scegli un profilo oppure **Nessun profilo**; il rail se lo ricorda.

La scelta è fissata al lancio. Modificare o eliminare un profilo più tardi non cambia un’esecuzione già avviata.

Se non scegli nulla, Specrails usa il profilo chiamato `default`, se esiste.

## Confrontali

Esegui spec simili con profili diversi, poi apri la scheda **Utilizzo**. Mostra i job di ogni profilo, quanti sono riusciti, quanto sono durati e quanti token hanno usato. Un modello più economico che richiede più tentativi potrebbe non far risparmiare nulla.

Poi: [scegli un modello per ruolo](3-customizing-models-per-agent.md).
