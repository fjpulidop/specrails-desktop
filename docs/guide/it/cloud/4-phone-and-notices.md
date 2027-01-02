# Il tuo telefono tramite il cloud {#cloud-phone}

Con i tuoi progetti in un [profilo nel cloud](1-profiles.md), Specrails Companion li legge anche con tutti i computer spenti, e ti avvisa quando un agente ha bisogno di te anche con l’app chiusa. Basta accedere con il tuo account: non c’è nulla da associare, e non serve lo stesso Wi-Fi.

## Accedere {#sign-in}

1. Sul telefono, apri [companion.specrails.dev](https://companion.specrails.dev).
2. **Su iPhone o iPad, aggiungi prima l’app alla schermata Home**: tocca Condividi, scegli **Aggiungi alla schermata Home** e continua dalla nuova icona. Una scheda del browser dimentica ciò che conserva dopo una settimana senza visite, e non riceve notifiche.
3. Scegli **Accedi con GitHub**, con l’account che usano i tuoi computer. Il telefono mostra delle lettere per ciascuno dei tuoi computer.
4. Su un computer, apri **Impostazioni ▸ Profili**. Sotto **Un telefono vuole entrare**, scegli **Fallo entrare…**. Anche lì ci sono delle lettere.
5. Se sono uguali, scegli **Sono le stesse** sul telefono e poi **Sono le stesse: fallo entrare** sul computer. Se non lo sono, non proseguire: qualcuno potrebbe essersi messo in mezzo.
6. Lascia Specrails aperto su quel computer finché i tuoi progetti non compaiono sul telefono.

Da quel momento il telefono può leggere tutti i progetti e tutte le missioni di tutti i tuoi profili.

## Cosa puoi fare dal telefono

Leggi i tuoi progetti con le loro Spec, catene e missioni, e vedi che cosa ti aspetta in ognuno e quanto è stato speso, così come li hanno lasciati i tuoi computer l’ultima volta. Se la connessione cade mentre l’app è aperta, continui a vedere l’ultima copia, e di quando è. Se la apri senza connessione, non mostra nulla finché non ce n’è una.

Il telefono può anche chiedere qualcosa a un computer, se lo permetti su quel computer. Attiva **Lascia che chieda cose a questo computer** quando fai entrare il telefono oppure, più avanti, attiva il suo interruttore sotto **Richieste dai tuoi computer e telefoni**. Può chiedere [le stesse cose di un altro computer](3-ask-another-computer.md#what-you-can-ask), e se quel computer è spento, ciò che chiedi lo aspetta fino a un’ora. Un lancio si interrompe se quel computer non ha ancora accettato i comandi del progetto: accettali lì. **Cosa hai chiesto**, nelle impostazioni dell’app, dice com’è andata ogni richiesta.

Finché è acceso un computer che accetta richieste da questo telefono, puoi anche scrivere o modificare una Spec, iniziare una missione e scegliere [su quale computer](2-several-computers.md#continue-here) prosegue. Far entrare o rimuovere un computer ed eliminare l’account si fa su un computer. Puoi anche [associare il telefono a uno](../integrations/4-mobile-companion.md) e lavorarci direttamente.

Finché l'app è aperta e uno di questi computer è acceso, i due si trovano tramite il cloud e poi parlano direttamente, con una connessione cifrata. Quello che chiedi riceve subito risposta, vedi l'agente mentre scrive e l'app dice **In diretta**. Se le vostre reti non lo permettono, o se la connessione cade, tutto continua tramite il cloud, un po' più lentamente. Per trovarsi, ciascuno chiede a un server pubblico di Cloudflare quale indirizzo internet ha: niente di tuo passa da quel server.

## Attivare le notifiche {#notices}

Nell’app, vai in **Impostazioni ▸ Cloud ▸ Notifiche** e scegli **Attiva le notifiche**. Il telefono ti chiede di consentirle.

| Notifica | Quando arriva |
| --- | --- |
| **Un agente ti aspetta** | Ti chiede di scegliere, ti fa una domanda prima della Spec successiva di un piano, vuole modificare un criterio, ha un lavoro pronto che aspetta il tuo via libera, o ha bisogno di qualcosa che puoi fare solo tu |
| **Il tuo agente ti ha risposto** | L’agente a cui hai scritto da questo telefono ha finito la sua risposta |
| **Una Spec si è fermata** | L’ha fermata una regola o un errore. Non arriva quando la fermi tu |
| **Una Spec è pronta**, **Una catena è pronta** | È stata costruita da sola, è consegnata e i suoi controlli passano, oppure non ne ha. Una catena avvisa una volta sola, alla fine |
| **Una Spec è terminata senza superare i suoi controlli** | È consegnata, ma il suo limite si è esaurito, o Specrails ha fallito più volte di seguito, e i suoi controlli falliscono |
| **Una Spec ha esaurito il suo limite dopo la consegna** | È consegnata, ma il suo limite si è esaurito, o Specrails ha fallito più volte di seguito, prima che si sapesse se i suoi controlli passano. Se erano ancora in corso, un’altra notifica ti dice come finiscono |
| **Un computer è stato rimosso** | Hai rimosso uno dei tuoi computer. Apri l’app: fino ad allora, quel computer potrebbe ancora inviare notifiche a questo telefono |

Tocca una notifica per andare alla sua missione, alla sua Spec o alla sua catena. Se il computer che ce l’ha accetta richieste da questo telefono, puoi decidere lì; altrimenti puoi solo leggerla. Se sono più di tre insieme, arrivano come una sola, che apre **Serve la tua decisione**.

Lì c’è anche ciò che non ti chiede nulla. Sotto **Novità**, quella schermata conserva per un giorno le Spec e le catene che i tuoi agenti hanno finito da soli, e le loro risposte a ciò che hai scritto da questo telefono, anche con le notifiche disattivate.

Se l’app era aperta in secondo piano, può darsi che un iPhone la riporti solo in primo piano, così come l’avevi lasciata. In quel caso è l’app stessa a dirti ciò che non hai ancora visto. Appena l’ha fatto, le notifiche spariscono dallo schermo del telefono.

Nella schermata in cui le attivi:

- **Che cosa dicono.** All’inizio arrivano **Senza nomi**: non dicono di quale progetto o Spec si tratta, perché il telefono le mostra anche con lo schermo bloccato. **Con i nomi**, lo dicono.
- **Chi le invia.** Disattiva l’interruttore dei computer da cui non vuoi riceverne.
- **Inviami una prova** controlla che arrivino.

## Quando non arriva nessuna notifica {#no-notices}

- **Le inviano i tuoi computer.** Uno spento, in sospensione, con Specrails chiuso o che non riesce a raggiungere Specrails Cloud non invia nulla.
- **Non hai confrontato le lettere con quel computer.** Quando fai entrare il telefono, le confronti con uno solo. Perché un altro invii notifiche, o accetti richieste, scegli **Confronta le lettere…** in **Impostazioni ▸ Profili** di quell’altro.
- **Sono disattivate lì.** Su quel computer, **Invia notifiche a questo telefono** deve essere attivo, in **Impostazioni ▸ Profili**.
- **Alcuni progetti non ne inviano**: quelli in **Locale**, e quelli che hai disattivato in **Impostazioni ▸ Notifiche** su quel computer.
- **È di prima.** Non avvisano di ciò che ti aspettava già quando le hai attivate, di ciò che è successo più di sei ore fa, né di ciò che aspetta da più di un giorno.
- **Hai l’app davanti.** È lei a dirti le novità. Appena dopo aver messo via il telefono, una notifica può metterci poco più di un minuto.
- **Hai già risposto.** Ciò a cui si può rispondere dal computer aspetta un minuto prima di arrivare al telefono.
- **Una domanda che l’agente fa con parole sue**, senza opzioni tra cui scegliere, avvisa solo se gli avevi scritto da questo telefono.
- **Non apri l’app da un po’.** Dopo circa sei settimane smettono di arrivare. La schermata dice fino a che giorno arrivano.
- **Un iPhone più vecchio.** Serve iOS 16.4 o successivo.

## Da sapere

- **Per accedere c’è un solo indirizzo**, companion.specrails.dev. L’app su specrails.dev/companion-app serve per associare.
- **I due modi funzionano insieme.** Puoi anche associare questo telefono a un computer. L’app ne mostra uno alla volta, prima la connessione diretta. Per vedere la copia del cloud, scegli **Leggi dal cloud** in **Impostazioni ▸ Cloud**.
- **Quando cambiano le chiavi di un profilo**, l’app non ne mostra nulla finché uno dei tuoi computer, con Specrails aperto, non l’ha preparato di nuovo.
- **Esci**, nelle impostazioni dell’app, cancella dal telefono tutto ciò che viene dal cloud. I tuoi progetti restano dov’erano.
- **Se perdi il telefono, [rimuovilo](5-keys-and-account.md#remove).** Chi lo ha in mano sbloccato può leggere i tuoi progetti, e chiedere cose ai computer che accettano le sue richieste.
