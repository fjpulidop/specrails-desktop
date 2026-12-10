# Intent: di’ il problema, non la soluzione {#intent-mode}

**Intent** è il modo in cui il lavoro inizia in Specrails. Descrivi il problema e il risultato che vuoi; Specrails ricava da lì la spec e tu la rivedi.

## L’intent

Un intent ha sei parti, e nessuna è la soluzione:

| Parte | Cosa ci va |
| --- | --- |
| **Problema** | Cosa non va oggi, per chi, e quando fa male |
| **Risultato cercato** | Cosa è vero una volta risolto |
| **Come lo sapremo** | Segnali che puoi osservare; diventano criteri di accettazione |
| **Chi e cosa riguarda** | Persone, schermate o sistemi |
| **Vincoli** | Limiti che ogni soluzione deve rispettare |
| **Domande aperte** | Ciò che ancora nessuno sa |

Se nomini una soluzione (“aggiungi una cache Redis”), l’intent conserva a cosa serve (“l’API risponde in meno di 200 ms”). La tua soluzione diventa un vincolo se la richiedi, o una domanda aperta se è solo un’opzione.

## Da dove nasce un intent

- **In una missione.** L’agente ti intervista e mostra una scheda **Intent**. Se la tua richiesta può essere letta in due modi, scegline uno con **Rispondi con questo**. Rispondi a ogni domanda aperta sulla scheda con **Rispondi qui**, poi invia tutte le risposte insieme con il pulsante in fondo. Una volta concordato, la scheda dice **Concordato**. Per saltare questo passaggio in una missione, invia `#noframe`; `#frame` lo riporta.
- **In Aggiungi spec.** Descrivi il problema e premi **Scrivere l’intent e una spec**.
- **Su qualsiasi spec.** L’intent sta sopra la descrizione; una spec che non ne ha offre **Aggiungi intent**.

Ogni agente che lavora sulla spec legge prima l’intent.

## Esplora o Delega

Un intent concordato offre due modi di proseguire:

- **Esplora** lo costruisce insieme a un agente, e la spec nasce da ciò che hai costruito. Usalo quando la forma non è ancora chiara, o quando hai bisogno di vederla.
- **Delega** fa scrivere la spec all’agente perché tu la riveda, e un rail la costruisce con [Implement](../pipeline/1-rails-and-jobs.md). Usalo quando sai già cosa vuoi.

## Avviare una sessione Intent

Scegli **Esplora**, poi **Inizia a esplorare**. Specrails crea una copia separata del progetto sul suo branch, dove l’agente può scrivere codice. Il tuo branch principale non viene toccato. Sul board compare una spec con l’etichetta **In Intent**; clicca l’etichetta per tornare alla missione.

Puoi anche esplorare una spec già esistente: scegli **Esplora con l’agente** dal suo menu. Quando viene consegnata, la spec viene riscritta a partire da ciò che è stato costruito e il suo testo originale resta come commento.

## Restare al comando mentre costruisci

Una barra sopra il campo del messaggio mostra lo stato dell’Intent. Aprila per vedere il branch, i file modificati e il costo reale finora.

- **Vedi modifiche** elenca ogni file modificato.
- **Sospendi Intent** ferma l’agente e tiene tutto. **Riprendi Intent** continua, anche dopo aver riavviato l’app.
- **Scarta** elimina la copia, il suo branch e la spec creata per essa, dopo la tua conferma. Una spec che esisteva prima torna com’era.
- **Scrivi in qualsiasi momento** per interrompere l’agente e reindirizzarlo.
- **Anteprima** apre la tua app quando l’agente l’ha avviata. Chiedigli di avviarla se non l’ha proposto.

Se la copia dell’Intent va persa, la barra dice che serve una revisione. **Chiudi questo Intent** esce da Intent e conserva il suo branch.

Una missione ha un solo Intent alla volta. Fuori da Intent, l’agente in una missione non scrive nel tuo codice.

## Lavorare su più repository

Un Intent può cambiare più repository. La scheda li nomina, e l’agente può aggiungerne un altro quando gli serve. Ogni repository ha la propria copia, tutte sullo stesso nome di branch, e la propria pull request quando affidi. Se uno dipende da un altro, Specrails registra l’ordine in cui unirli.

Vedi [un progetto, più repository](../getting-started/6-multiple-repositories.md).

## Affidare {#intent-hand-off}

Quando sei soddisfatto del risultato, premi **Affida**. È disponibile quando almeno un file è cambiato. Si apre la scheda **Trasforma questo Intent in una PR revisionata** con rail, motore e modello già scelti; **Cambia impostazioni** ti lascia sceglierne altri. Premi **Lancia**, oppure **Non ancora** per tornare indietro.

Il rail poi:

1. Scrive la spec a partire da ciò che hai costruito.
2. Esegue i controlli del progetto.
3. Rivede la modifica e corregge ciò che i controlli o il revisore hanno segnalato.
4. Archivia la spec finita e prepara la consegna.

Il risultato compare nella missione come consegna da [rivedere](3-review-and-delivery.md). Con più repository c’è un solo affidamento e una pull request per ciascuno.

Se si ferma prima della consegna, il tuo lavoro è al sicuro. Usa **Torna in Intent** per continuare con l’agente, che riceve cosa è andato storto, oppure **Rilancia** per riprovare. L’esecuzione può anche [chiederti qualcosa](3-review-and-delivery.md#run-questions), per esempio se tenere una modifica che nessuno ha richiesto.

## Controlli prima della revisione {#checks}

La modifica va al revisore solo dopo che i controlli passano. Specrails esegue i comandi in **Impostazioni del progetto ▸ Comandi di verifica** oppure, se non ce ne sono, i controlli che trova nel repository, più quelli proposti dalla modifica stessa.

Se un controllo non può essere eseguito su questo computer (manca uno strumento, o un registry privato rifiuta l’accesso), l’esecuzione si ferma o ti chiede cosa fare. Se la tua CI esegue quel controllo, apri **Cambia impostazioni** prima di lanciare e attiva **Lascia la verifica alla CI se un controllo non può essere eseguito qui**. L’esecuzione continua allora, il pacchetto e la pull request dicono che è **Non verificato in locale**, e dovresti controllare la CI prima di unire. I controlli che possono essere eseguiti devono comunque passare.

## Jira

Un intent non viene mai inviato a Jira, e nulla raggiunge Jira mentre esplori. In un progetto collegato a [Jira](../integrations/3-jira-integration.md), il ticket viene creato quando la consegna raggiunge la revisione.

## Se non riesci ad avviare

Se **Inizia a esplorare** è disattivato, la scheda dice cosa manca. Aggiorna Specrails Core in **Impostazioni ▸ Aggiornamenti** se ne chiede uno più recente.
