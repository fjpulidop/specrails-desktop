# Capire i ruoli degli agenti {#agents}

Quando un rail esegue Implement, il lavoro è diviso tra agenti specializzati. Ognuno ha un solo compito, così puoi vedere dove una modifica è stata pianificata, costruita e controllata.

## Chi fa cosa

| Ruolo | Cosa fa |
| --- | --- |
| **Architetto** (`sr-architect`) | Legge la spec e il tuo codice e pianifica la modifica |
| **Sviluppatore** (`sr-developer`) | Scrive il codice e i test |
| **Revisore** (`sr-reviewer`) | Controlla il risultato rispetto alla spec e può rimandarlo indietro |

L’agente con cui parli in una missione è un altro. Esplora, crea spec e avvia le esecuzioni; questi tre lavorano dentro un’esecuzione.

Ogni ruolo riceve per prima cosa l’[intent](../missions/6-intent-mode.md) della spec: perché si vuole la modifica e cosa deve ottenere.

## Aprire la pagina Agenti

La pagina Agenti appartiene a un progetto e non ha un pulsante tutto suo:

1. Passa a **Board** e scegli il progetto.
2. Premi **Cmd+4** (**Ctrl+4** su Windows e Linux).

Ha tre schede:

- **Profili**: salva quali modelli usano i ruoli. Vedi i [profili](2-profiles-and-the-balanced-default.md).
- **Utilizzo**: come sono andati i job di ogni profilo.
- **Catalogo**: leggi i tre ruoli e aggiungi [agenti personalizzati](4-custom-agents-catalog.md).

Non ti serve questa pagina per lavorare con Specrails. I ruoli sono inclusi nell’app e non richiedono configurazione.

## Guarda il risultato, non l’etichetta

Il nome di un ruolo non dimostra che il suo lavoro sia buono. Apri il [job](../pipeline/2-the-job-detail-view.md) per vedere ogni passaggio, i controlli eseguiti e cosa ha trovato il revisore.
