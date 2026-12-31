# Dall’Intent alla Spec

Di’ cosa vuoi. L’agente guarda il tuo progetto e mette per iscritto la tua richiesta come **Intent**: cosa potrai fare e come saprai che è finito. Leggi una scheda e premi un pulsante. Da quel momento è una **Spec**: ciò che l’agente costruisce e ciò con cui si verifica il suo lavoro.

## Cosa succede

1. **Dici cosa vuoi**, con parole tue, in una missione.
2. **L’agente guarda il tuo progetto.** Mentre definisce cosa costruire, si limita a leggere: non può modificare nulla. Se la tua cartella è indietro rispetto al [branch di integrazione](../building/5-checkouts-and-ports.md) da cui parte la costruzione, guarda ciò che c’è in quel branch, e la scheda te lo dice.
3. **Presenta l’Intent** su una scheda. Una riga sopra la casella del messaggio lo mostra, e il pannello si apre da solo la prima volta; **Esc** lo chiude.
4. **Auto Check lo legge** con occhi nuovi, e l’agente risolve ciò che emerge.
5. **Dici di sì.** Non serve aspettare la lettura: premi, e si va avanti appena l’Intent è stato letto. Se emerge qualcosa a cui solo tu puoi rispondere, tutto si ferma e la scheda te lo dice.

## Cosa dice la scheda

| Sulla scheda | Cosa ti dice |
| --- | --- |
| Il titolo e la prima riga | Cosa potrai fare quando sarà finito |
| **Questo lo decidi tu** | Ciò a cui solo tu puoi rispondere, tre domande al massimo |
| **Quando sarà fatto** | I criteri: cosa deve essere vero, una riga ciascuno, e come si verifica |
| **Cosa farò se non dici nulla** | Cosa ha deciso l’agente per te, perché, e l’altro modo di farlo |
| **Come lo vedrai** | La prima cosa da fare per vederlo funzionare |
| **Attenzione** | Sopra i pulsanti: ciò che non si può annullare, o ciò che altre persone noteranno |
| **Cosa viene dopo** | Ciò che hai chiesto e che questo Intent lascia per più avanti |
| In fondo, ripiegato | **Problema**, **Cosa lascio fuori**, **Cosa va rispettato**, **Cosa ho trovato** nel progetto e cosa ha detto **Auto Check** |

Un Intent dice cosa e perché, mai come. Se una parte del come ti sta a cuore, dilla: va in **Cosa va rispettato**. Quando una schermata cambia forma, l’agente aggiunge uno schizzo senza che tu lo chieda. Con più repository, la scheda dice anche quali modifica il lavoro.

## Rispondi a ciò che spetta a te

Ogni domanda arriva con le risposte adatte al tuo progetto, e con un esempio in cifre quando serve. Scegline una, scrivi la tua in **Qualcos’altro…** oppure scegli **Lascia decidere all’agente**. Ciò che la tua risposta aggiunge o toglie si legge subito sotto la domanda. Se cambia qualcosa che non era pronto, l’agente lo scrive e tutto viene riletto; se intanto dici di sì, il tuo sì aspetta.

Una risposta è **Consigliata** solo quando la chiedono le tue stesse parole o il tuo progetto, o quando quasi chiunque la sceglierebbe. Se non tocchi la domanda, con il tuo sì accetti quella, e la scheda lo dice accanto ai pulsanti. Quando ogni risposta ti darebbe qualcosa di diverso, nessuna è consigliata e la domanda ti aspetta: finché non rispondi, non si salva né si costruisce nulla.

## Cambia ciò che non ti piace

- **Ciò che ha deciso l’agente**: scegli l’altro modo, o scrivi cosa vuoi al suo posto. **Lascialo com’era** torna a ciò che aveva deciso l’agente.
- **Un criterio**: riscrivilo, toglilo, oppure usa **Aggiungi un criterio**.
- **Tutto il resto**: riscrivilo sulla scheda, o dillo all’agente nella conversazione.

Ciò che cambi a mano viene riletto prima di essere costruito. Se l’agente riformula qualcosa che avevi scritto tu, la scheda mostra cosa diceva prima.

Alcuni criteri puoi giudicarli solo tu, per esempio “trasmette calma”. Riportano **A tuo giudizio** e non bloccano mai una consegna: la consegna li elenca perché tu li guardi.

Un Intent può continuare in un’altra missione: aprine una e chiedilo con il suo numero, per esempio #12. Da quel momento è lì, e la missione da cui viene dice dove è andato.

## Di’ di sì

Basta premere una volta per accettare l’intera scheda e salvarla come Spec. Non devi accettare nulla punto per punto.

- **Costruisci ora**: l’agente la costruisce in questa conversazione, con te.
- **Lascia che si costruisca da solo**: va su un rail, in una missione tutta sua, e tu continui con altro. La missione in cui l'hai definita viene archiviata e la nuova prende il suo posto. Resta se ha altro in sospeso, e torna se annulli. **Limiti…** stabilisce quanto tempo e quanto denaro può usare al massimo.
- **Salva e basta**: per costruirla un altro giorno.

Vale anche dirlo nella conversazione: “vai”, “lascia che si costruisca da solo”. La Spec conserva le parole con cui hai detto di sì.

**Annulla** ritira il tuo sì finché non è stato costruito nulla. Vedi [dal vivo o da sola](../building/1-live-or-alone.md).

## Cosa fa Auto Check

Auto Check è un secondo lettore. Conosce ciò che hai scritto tu, ma non ciò che ti ha risposto l’agente. Legge l’Intent come lo leggerebbe un agente che dovesse costruirlo da solo, e segnala ciò che è vago, ciò che nessun criterio copre e ciò che dovrebbe indovinare. L’agente della tua missione risponde alle domande la cui risposta è già nel progetto e corregge il resto; ciò che sai solo tu diventa una domanda sulla scheda. Auto Check legge due volte al massimo, e la seconda solo ciò che è cambiato. Se non si riesce a leggere l’Intent, la scheda dice perché e offre **Riprova**. Quando è qualcosa di passeggero, come restare senza connessione, il sì che hai dato resta valido: la lettura riparte da sola e, appena finita, si va avanti.

Ciò che ha risolto si trova in fondo alla scheda, sotto **Auto Check**. Se c’è ancora qualcosa che cambierebbe, scegli **Usalo**, **Lascia che lo risolva l’agente** oppure **Va bene così**. Puoi anche dire di sì con questo in sospeso. Se emerge mentre il tuo sì aspetta la lettura, la scheda te lo mostra prima e chiede di premere una seconda volta.

**Avvia Auto Check e salvalo**, in **Altre azioni** finché resta qualcosa da risolvere, va avanti senza di te: prende le risposte consigliate, risolve ciò che è segnalato e salva la Spec. Non comincia a costruire, e si ferma se resta qualcosa a cui solo tu puoi rispondere.

## Piccole modifiche

Quando l’agente vede che il lavoro è poco, la scheda dice **Piccola modifica** ed è più corta. Il resto è sotto **Dettagli**, che dice quante decisioni ha preso l’agente per te. Viene letta una volta e costruita con meno cerimonie, ma con le stesse garanzie: la propria copia, una prova di ogni criterio, una revisione indipendente e una pull request. **Guardalo più a fondo** la tratta come qualsiasi altra.

## Un piano di più Spec

Per qualcosa di più grande, l’agente definisce la prima parte, una che puoi usare appena è finita, e mette sotto **Cosa viene dopo** tutto il resto che hai nominato. Con **Definisci anche questo**, sotto quell’elenco, l’agente scrive il resto e hai un piano: più Intent in ordine, a cominciare da quello che hai davanti, così come l’hai lasciato. Quello puoi accettarlo senza aspettare gli altri. Una sola scheda mostra i passi del piano, ognuno con ciò che potrai fare quando sarà finito, e ciò che devi decidere per iniziare. Ciò che chiedono i passi successivi e ciò che ha deciso l’agente occupano una riga ciascuno, che si apre. Apri un passo per leggerlo per intero o per cambiarlo. Ciò che chiedono più passi viene chiesto una volta sola.

**Costruisci il piano** lo accetta e comincia dal primo passo, qui con te; gli altri seguono da soli, uno dopo l’altro, come una [catena](../building/4-chains.md). Quello che ha ancora bisogno di una tua risposta la aspetta quando arriva il suo turno. **Lascia che si costruisca da solo** li costruisce tutti senza di te, e **Salva e basta** li lascia salvati.

## Spec senza conversazione

Anche un assistente collegato tramite [MCP](../integrations/5-mcp-server.md) può presentare un Intent. Viene letto allo stesso modo, e il sì resta tuo. Una Spec più vecchia senza criteri si apre come Intent la prima volta che la costruisci.
