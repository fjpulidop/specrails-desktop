# Dall’Intent alla Spec

Prima che qualsiasi cosa venga costruita, l’agente mette per iscritto ciò che vuoi come **Intent**. Quando è completo e lo hai accettato, lo salvi come **Spec**: da quel momento è ciò che l’agente costruisce, e i suoi criteri cambiano solo tramite emendamento.

## La scheda Intent

Quando l’agente ti ha capito, presenta l’Intent. Una riga sopra la casella del messaggio lo mostra, e il **pannello della Spec** si apre da solo la prima volta. Puoi correggere ogni campo a mano, oppure dicendolo all’agente.

| Campo | Cosa contiene |
| --- | --- |
| **Titolo** | Una riga che gli dà un nome |
| **Problema** | Perché vale la pena farlo |
| **Risultato** | Cosa sarà vero quando sarà fatto |
| **Criteri** | Ciascuno, qualcosa che chiunque può guardare per rispondere sì o no |
| **Vincoli** | Cosa va rispettato: tecnica, compatibilità, stile |
| **Fuori ambito** | Cosa non va toccato |
| **Domande aperte** | Ciò che l’agente non ha potuto chiarire leggendo il codice |
| **Repository** | Con più repository: quelli che il suo lavoro modifica |

Un Intent dice cosa e perché, mai come. Il come spetta all’agente. Se devi imporre una parte del come, mettila in **Vincoli**. In un progetto con più repository, **Repository** dice quali modifica il suo lavoro. L’agente li individua leggendo il codice; tu li correggi nell’Intent, o nella Spec salvata finché non viene costruita. Senza di essi non si salva né si costruisce.

## Accettare i criteri

I criteri sono tuoi. L’agente ne propone la formulazione, segnata come **Formulato dall’agente**; nessuno conta finché non lo **Accetti** (**Accetta i N in sospeso** li prende tutti). Puoi modificarli, rimuoverli o usare **Aggiungi un criterio**.

Ogni criterio ha un tipo:

- **Verificabile**: un test o una prova lo dimostrerà.
- **A tuo giudizio**: solo tu puoi dire se è soddisfatto, per esempio “trasmette calma”. Non blocca mai una consegna; la consegna lo elenca perché tu lo guardi.

## Risolvere le domande aperte

Rispondi a ogni domanda, oppure scegli **Decidi tu**: l’agente deciderà mentre costruisce e annoterà perché.

## Controllare con un lettore nuovo

Prima che venga salvato, Specrails dà l’Intent a un lettore nuovo: un altro modello che non ha visto la vostra conversazione, esattamente come lo riceverebbe un agente che lo costruisce da solo. Il lettore segnala i criteri vaghi, le parti del risultato che nessun criterio copre e tutto ciò che dovrebbe indovinare. Può suggerire di dividere un Intent che contiene due risultati indipendenti.

Ogni segnalazione sta accanto a ciò che riguarda. **Usa il suggerimento**, **Aggiungi come criterio**, riscrivilo tu, oppure scegli **Va bene così**. Una segnalazione che pone una domanda ha un suo campo di risposta: scrivi la tua risposta, oppure scegli **Lo lasci all’agente**. In entrambi i casi diventa una delle domande aperte. L’agente nella conversazione vede le stesse segnalazioni e può aiutarti a risolverle. **Controlla con un lettore nuovo** lo rilegge; dopo la prima lettura, viene letto solo ciò che è cambiato.

## Lascia fare ad Auto Check

**Auto Check** risolve tutto per te, passata dopo passata, fino a salvare la Spec. Accetta i criteri, lascia tutte le domande all'agente, usa i suggerimenti del lettore e fa rileggere ciò che è cambiato. Il pulsante mostra la passata in corso. Fa al massimo 4 passate, e ognuna è una chiamata al modello della missione.

Servono un titolo, un problema, un risultato e almeno un criterio (e i repository, se sono più di uno). **Ferma** lo interrompe, e così una modifica all'Intent; ciò che era risolto resta. Se qualcosa non si può risolvere senza di te, si ferma e lo dice. Alla fine elenca i criteri riscritti o aggiunti e le domande lasciate all'agente: guardali prima di costruire, perché non li hai ancora letti.

In un piano con più Intent, **Auto Check di tutti** fa lo stesso con ognuno, in ordine, e li salva. Se uno ha bisogno di te, lo lascia e passa al successivo; **Ferma** interrompe tutto il percorso. Poi ogni riga dice che cosa è stato risolto in quella Spec. Non avvia mai il piano.

## Salvarlo

**Prima di poterlo salvare** elenca ciò che manca: un titolo, un problema, un risultato, almeno un criterio, criteri in attesa della tua accettazione, domande né risposte né lasciate all’agente, e segnalazioni del lettore non risolte. Quando non manca nulla, **Salva come Spec**.

Una Spec salvata riceve il suo numero e compare sul Board. Poi costruiscila: **Costruiscila dal vivo** oppure **Lancia su un rail…**. Vedi [dal vivo o da sola](../building/1-live-or-alone.md). Oppure lasciala salvata e costruiscila più tardi.

## Un piano di più Spec

Per qualcosa di più grande, l’agente può presentare più Intent in ordine: un piano. Una striscia sopra la casella del messaggio lo mostra (**Piano di N Specs**). Ogni Intent viene accettato, letto e salvato come qualsiasi altro. Una volta salvati tutti, il piano può essere lanciato come [catena](../building/4-chains.md).

## Spec senza conversazione

Anche un assistente collegato tramite [MCP](../integrations/5-mcp-server.md) può presentare un Intent. Passa per gli stessi controlli, e salvarlo resta compito tuo. Una Spec più vecchia senza criteri si apre come Intent la prima volta che la costruisci.
