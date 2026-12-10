# Cos’è Specrails

Specrails è un’app che trasforma un’idea software in una spec precisa, un’implementazione e una consegna che puoi rivedere. Inizi in Mission, dove lavori parlando con un agente. Il Board mostra lo stesso progetto come spec e rail. Vedi [Mission e Board](5-the-dashboard-tour.md).

## Il tuo primo percorso

1. Installa l’app e accedi a un provider di IA.
2. Prova il [progetto di esempio](3-try-the-sample-project.md), [aggiungi il tuo progetto](4-adding-your-first-project.md) oppure [crea un nuovo prodotto](8-create-a-new-product.md) a partire da un’idea.
3. Apri una missione e descrivi il problema. L’agente concorda con te un [intent](../missions/6-intent-mode.md) prima di scrivere una spec.
4. Esplora la modifica con l’agente, oppure delega la spec a un rail e segui le sue prove.
5. Rivedi ogni repository interessato prima di accettarne la consegna.

Oltre a implementare, una missione può esplorare, esaminare file, usare il browser e supervisionare processi. Una spec registra cosa deve cambiare; un loop definisce come procede il lavoro. Sono decisioni separate.

## Cosa viene eseguito e dove

Specrails è un’unica app. Desktop include il suo motore, **Specrails Core**: quando aggiungi un progetto, Desktop usa Core per preparare i file di workflow di cui ha bisogno il tuo provider, e il loop Implement integrato usa Core per pianificare, sviluppare, verificare e revisionare la modifica prima di restituire il risultato a Desktop. Desktop gestisce tutto il resto: missioni, Board, worktree, commit, pull request e cronologia.

Desktop e Core lavorano tramite una CLI di programmazione che installi e a cui accedi (come Claude Code o Codex CLI), oppure tramite un motore locale compatibile con OpenAI che colleghi. Una cronologia di progetto locale non significa che le chiamate ai modelli restino sul tuo computer: le chiamate ai provider e le integrazioni configurate possono inviare contesto e generare costi.

## Core è integrato in Desktop

Core non è un prodotto a parte. Non lo installi, non lo avvii da un terminale e non lo aggiungi ai tuoi repository. Desktop ne include una versione testata; **Impostazioni ▸ Aggiornamenti ▸ Specrails Core** mostra la versione in uso e applica gli aggiornamenti di Core a tutti i tuoi progetti. Vedi gli [aggiornamenti](../settings/5-updates.md).

Questa guida descrive il flusso di lavoro attuale del prodotto. Se un comando non è disponibile, controlla la versione installata e le [note di rilascio](https://github.com/fjpulidop/specrails-desktop/releases).

Continua con l’[installazione](2-installing-and-first-run.md) o con la [tua prima missione](../missions/1-first-mission.md).
