# Il companion mobile {#mobile-companion}

Specrails Companion è l’app per telefono e tablet del tuo Specrails Desktop. Da lì segui e indirizzi le missioni, definisci e salvi Spec, le costruisci dal vivo o le lanci su un rail, rispondi a ciò che ha bisogno di te e tieni d’occhio la spesa. È un telecomando per il tuo Desktop: il lavoro continua a girare sul tuo computer.

Questa pagina spiega come associarla a un computer. Puoi anche [accedere tramite il cloud](../cloud/4-phone-and-notices.md): non c’è nulla da associare, l’app legge i tuoi progetti anche con tutti i computer spenti, e ti avvisa di ciò che ha bisogno di te anche quando è chiusa.

## Prima di iniziare

- **Usa l’ultimo Specrails Desktop.** L’app richiede un Desktop recente. Con uno più vecchio mostra **Aggiorna Specrails Desktop**: aggiorna Desktop (**Impostazioni ▸ Aggiornamenti**), poi ricontrolla.
- **Apri l’app.** Sul telefono vai su specrails.dev/companion-app e aggiungila alla schermata Home.
- **Vuoi solo dare un’occhiata?** Apri la demo. Ha dati di esempio e ogni schermata, ma le sue azioni rispondono solo che la demo serve per guardare.

## Associare il telefono

L’associazione usa due codici QR, quindi non devi digitare nulla:

1. Su Desktop, scegli **Companion** nella barra del titolo (apre **Impostazioni ▸ Mobile**). **Attiva** l’accesso mobile e scegli **Associa companion web**. Compare un codice QR.
2. Nell’app sul telefono, scegli **Connetti a Desktop** e inquadralo. Il telefono mostra poi un codice QR tutto suo.
3. Su Desktop, premi **Scansiona il codice del telefono** e avvicina il telefono alla fotocamera del computer. Desktop dice **✓ Associato**.

Se una fotocamera non funziona, associa con un codice. Su Desktop scegli **Associa con un codice**: appare un codice di 8 caratteri, valido tre minuti e una sola volta. Sul telefono scegli **Associa con un codice** e scrivilo. I due schermi mostrano allora lo stesso numero di 4 cifre: controlla che coincidano e premi **Associa** su Desktop. Se il numero su Desktop non è quello mostrato dal telefono, premi **Rifiuta**. Su Windows, consenti Specrails sulle reti private se il firewall lo chiede.

Puoi associare un telefono a più Desktop, per esempio un Mac di lavoro e uno di casa. **Impostazioni ▸ Desktop associati** nell’app li elenca: toccane uno per passarci.

## Orientarsi

- **Il menu.** Tocca il pulsante rotondo in alto a sinistra, oppure scorri verso destra dalla prima schermata. Contiene **Serve la tua decisione**, i tuoi **Progetti**, le missioni **Recenti** e **Vedi tutto**. In fondo ci sono **Impostazioni**, **Cerca** e **Nuova missione**.
- **Ricerca.** **Cerca** nel menu trova missioni (titoli e messaggi), Spec, file e progetti, raggruppati per tipo.
- **Indietro e Avanti.** Scorri verso destra per tornare indietro e verso sinistra per andare avanti, come in un browser. La schermata verso cui vai si vede sotto mentre scorri.
- **Home.** **Su cosa lavoriamo?** Scegli un progetto e sotto di esso un modello, descrivi la missione e invia. Sopra c’è la scheda **Serve la tua decisione**, che elenca ciò che ti aspetta.

## Cosa puoi fare dal telefono

### Missioni

In una missione puoi:

- guardare la risposta mentre l’agente la scrive, e cosa sta facendo intanto: sopra la casella del messaggio, il primo pulsante è la Spec della missione (a che punto è e cosa manca), e altri aprono il suo piano e i suoi agenti;
- inviare un messaggio mentre lavora: aspetta sotto **In coda per il prossimo turno**, dove puoi modificarlo, usare **Indirizza ora** o rimuoverlo. Senza connessione parte da solo appena la connessione torna;
- allegare una foto o un file con **+**;
- vedere le app avviate dall’agente, con l’indirizzo per aprirle sulla tua rete.

Sotto ogni risposta dell’agente hai **Copia** e **Dirama da qui**. Un branch è una nuova missione con la conversazione fino a quel punto. Il menu **…** della missione ha **Dirama in una nuova missione**, **Rinomina**, **Aggiungi ai preferiti**, **Archivia** e **Sposta nel cestino** (con **Annulla**). I preferiti sono gli stessi che mostra Desktop.

### Una Spec

La schermata della Spec si apre dal suo pulsante nella chat, dal board o dai rail. Fa ciò che fa il pannello della Spec su Desktop:

- **Mentre è un Intent**: leggerlo, rispondere a ciò che solo tu puoi decidere, cambiare ciò che vuoi e dire di sì una volta sola: **Costruisci ora**, **Lascia che si costruisca da solo** o **Salva e basta**. Un testo che contiene un percorso del tuo computer non si può modificare sul telefono: cambialo su Desktop.
- **Salvata**: costruirla ora, oppure lasciare che si costruisca da sola con il suo limite.
- **In costruzione**: ogni criterio con la sua prova, cosa manca prima della consegna, l’ultima verifica, la revisione, le decisioni, le regole e cosa ha fatto il supervisore. Ogni cosa che ti aspetta è una scheda con la sua decisione.
- **Consegnata**: se GitHub accetta adesso la sua pull request, in fondo alla schermata, dove resta mentre la Spec scorre, con **Unisci**; quando il suo agente può sistemarla, **Risolvi i conflitti**, **Sistema i controlli** o **Aggiorna**. Vedi [l’unione](../building/3-verification-review-and-delivery.md#merging).

Le regole **La macchina** e **Ciò che ha solo una persona** si vedono sul telefono ma si cambiano su Desktop.

### Board, rail e catene

La barra in fondo a una missione passa tra la chat, **Board** e **Statistiche**. Su **Board**, ogni scheda mostra lo stato della sua Spec. **Rail** elenca le Spec che l’agente costruisce da solo, con tempo e spesa rispetto al loro limite, e cosa aspettano quelle in pausa. Le catene compaiono sopra: lanciane una con chi costruisce le sue Spec e un limite per tutte, mettila in pausa con **Metti in pausa**, usa **Lancia di nuovo** e, una volta finita, uniscila con **Unisci**. Ordinare, rinominare e sciogliere una catena si fa su Desktop.

### Serve la tua decisione

**Serve la tua decisione** raggruppa per progetto tutto ciò che ti aspetta, come fa [Da gestire](../getting-started/7-the-inbox.md) su Desktop. Puoi posticipare una riga o segnarla come fatta; Desktop vede lo stesso. Quando le Spec sui tuoi rail aspettano che tu acceda, la riga dice a quale servizio e su quale computer. Lo fai lì, e loro riprendono da sole.

### Opzioni del progetto

Il menu **…** di un progetto apre le sue impostazioni, **Codice** (i file del progetto) e **Cestino**. **Cestino** conserva missioni e Spec eliminate; **Ripristina** ne riporta una indietro. L’eliminazione definitiva si fa su Desktop.

**Statistiche** mostra la spesa in IA e il suo andamento e i token, per 7, 30 o 90 giorni e per provider.

### Tablet

Su uno schermo largo, le missioni mostrano l’elenco accanto alla conversazione, e due missioni affiancate. Con una tastiera, **⌘↵** invia, **Esc** torna indietro e **⌘1–3** cambiano sezione.

### Chiaro o scuro

**Impostazioni ▸ Aspetto ▸ Tema** nell’app ha **Sistema**, **Chiaro** e **Scuro**.

## Permessi

Il telefono segue le stesse regole del [server MCP](5-mcp-server.md) di Desktop. **Impostazioni ▸ MCP** su Desktop decide cosa può fare: fare modifiche, spendere denaro in lavoro di IA o compiere passi che non si possono annullare. Un’azione disattivata lo dice sul telefono.

Quando lanci una Spec su un rail, o una catena, vedi prima il suo limite di tempo e di denaro. Anche scrivere a un agente costa, e non chiede conferma. Un passo che non si può annullare mostra esattamente cosa farà e aspetta il tuo **Sì**.

In **Impostazioni ▸ Mobile** su Desktop puoi limitare un dispositivo associato ad alcuni progetti. Quel dispositivo mantiene Spec, rail e Serve la tua decisione di quei progetti. Le missioni richiedono l’accesso a ogni progetto.

## Fuori dal tuo Wi-Fi

Un telefono associato parla direttamente con il tuo computer, tramite una connessione cifrata. Così le tue missioni, Spec e codice non passano mai da un nostro server.

Solo l’associazione con un codice e la riconnessione ne usano uno: il telefono e Desktop si trovano tramite una piccola casella su specrails.dev. Trasporta i dettagli della connessione (indirizzi di rete e identificatori dei dispositivi), che scadono dopo 60 secondi, e nulla sui tuoi progetti.

Sullo stesso Wi-Fi funziona e basta. Fuori casa, metti i due dispositivi sulla stessa rete privata, per esempio con **Tailscale**: installalo sul computer e sul telefono e accedi allo stesso account.

Senza una rete privata, il telefono può comunque leggere i tuoi progetti e chiedere cose ai tuoi computer [tramite il cloud](../cloud/4-phone-and-notices.md).

## Risoluzione dei problemi

- **Non si associa o non si riconnette.** Controlla che i due dispositivi siano sullo stesso Wi-Fi o sulla stessa rete privata, e che la rete non isoli i dispositivi tra loro. Assicurati che Desktop sia in esecuzione e che **Impostazioni ▸ Mobile** mostri l’accesso attivo. Poi riapri la schermata di associazione per un nuovo codice QR.
- **Mostra Aggiorna Specrails Desktop.** Aggiorna Desktop sul tuo computer, poi ricontrolla.
- **Un’azione dice che è disattivata.** Attivala in **Impostazioni ▸ MCP** di Desktop.
- **Manca un progetto.** Il dispositivo potrebbe essere limitato ad alcuni progetti in **Impostazioni ▸ Mobile** di Desktop.

## Da sapere

- **Notifiche mentre l’app è aperta.** Il telefono ti avvisa, in qualsiasi progetto, quando un rail consegna, si ferma (con la regola che l’ha fermato) o chiede di emendare un criterio, e quando qualcosa ha bisogno di te. Una volta chiusa l’app, la sola associazione non ne porta nessuna.
- **Le notifiche con l’app chiusa** arrivano [tramite il cloud](../cloud/4-phone-and-notices.md#notices), se accedi sul telefono e le attivi.
- **Tieni Desktop in esecuzione.** Un telefono associato parla con un Desktop in esecuzione. Se il tuo computer va in sospensione o Desktop si chiude, gli aggiornamenti in diretta si fermano finché non torna. [Mantieni il computer attivo](../insights/4-background-processes.md) lo evita.
- **Sul telefono non gira nulla.** I repository, le sessioni dei provider e il lavoro degli agenti restano sul tuo computer.
