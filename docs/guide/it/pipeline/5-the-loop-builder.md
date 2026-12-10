# Costruire un loop personalizzato riutilizzabile {#loop-builder}

Un loop è il processo che un rail segue: un insieme di passaggi collegati che si ripete finché il lavoro non è finito. **Loop** contiene quelli inclusi nell’app, quelli che crei tu e una galleria di modelli. Sono condivisi da tutti i tuoi progetti.

## Partire da uno esistente

- **Integrati.** **Implement** e **Fix PR CI** sono inclusi nell’app, più **Test in Mobile Device** con il plugin di test mobile. Puoi modificarli: dopo la pubblicazione, la tua versione viene usata ovunque. **Ripristina originale** torna a quella inclusa nell’app, e **Duplica** ne fa una copia separata. Non si possono eliminare.
- **Modelli.** Clicca **Usa modello** per ottenere una copia, adattala e pubblicala. Per esempio, **Freestyle** affida la spec al modello con piena libertà, **SDD Quick (OpenSpec)** segue un breve processo che parte dalla spec, e **Controllo del drift** confronta le tue spec con il codice senza cambiare nulla. I modelli segnati **Richiede spec** girano su un rail; quelli **Autonoma** si eseguono da **Loop**.
- **Da zero.** Clicca **Nuovo loop**.

## Costruirlo

Trascina i passaggi dall’elenco a sinistra e collegali. Seleziona un passaggio per configurarlo. I tipi principali sono:

- **IA**: un prompt o un ruolo di agente che fa il lavoro.
- **Verifica** e **Shell**: eseguono i tuoi controlli o un comando.
- **Decisione** e **Condizione**: scelgono dove andare dopo. È così che un loop si ripete.
- **Approvazione** e **Domanda**: aspettano te.
- **Fine**: termina con successo o con errore.

Il percorso disegnato dalle frecce è l’ordine dei passaggi. **Disponi** riordina la tela. Un pannello elenca i problemi da correggere, e **Anteprima** mostra cosa invierà ogni passaggio senza eseguire nulla.

Un buon loop controlla il proprio lavoro: dopo ogni modifica, esegue un controllo e, se fallisce, rimanda l’errore per farlo correggere. Dai a ogni ruolo solo l’accesso che gli serve.

## Agenti, modelli ed effort

Seleziona un passaggio agente per scegliere il suo provider, modello ed effort di ragionamento, oppure lasciali vuoti per usare quelli della missione o del rail. I passaggi con lo stesso ruolo in un loop condividono queste impostazioni.

## Fissare i limiti

Apri **Impostazioni avanzate ▸ Limiti di esecuzione**, così un loop non gira mai all’infinito:

| Limite | Cosa fa |
| --- | --- |
| **Iterazioni massime** | Quante volte può ripetersi |
| **Timeout (min)** | Quanto può durare l’intera esecuzione. 0 significa nessun limite di tempo |
| **Costo max ($)** | Si ferma prima del passaggio successivo quando l’esecuzione è costata questa cifra. Può superarla di un passaggio |

## Pubblicare ed eseguire

Un loop è una **Bozza** finché non premi **Pubblica**. Mentre modifichi un loop pubblicato, i rail continuano a usare l’ultima versione pubblicata. Non puoi modificare né eliminare un loop mentre è in esecuzione.

I loop pubblicati che richiedono una spec compaiono nel selettore dei loop del rail. Gli altri partono con **Esegui**, dove scegli il progetto, il provider e il modello, e facoltativamente **Metti in pausa e chiedi a (USD)**, una cifra alla quale l’esecuzione ti chiede se proseguire.

In un progetto con più repository, scegli il repository di ogni comando.

Usa **Esporta** e **Importa** per spostare i loop tra computer.

## Convertire i loop più vecchi

I loop creati con il motore precedente potrebbero non partire più. Se un rail lo dice, apri il loop in **Loop** e scegli **Converti in Core**. Salva una bozza; rivedila e pubblicala. L’originale si può comunque esportare.

**Verifica della migrazione a Core** compare finché hai loop più vecchi. Premi **Verifica** per vedere quali richiedono attenzione. Non cambia nulla.
