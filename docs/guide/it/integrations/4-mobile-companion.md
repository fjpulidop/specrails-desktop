# Il companion mobile {#mobile-companion}

Specrails Companion è l’app per telefono e tablet del tuo Specrails Desktop. Da lì decidi le consegne, rispondi a ciò che ha bisogno di te, segui e indirizzi le missioni mentre l’agente scrive, recuperi le esecuzioni e avvii il lavoro successivo. È un telecomando per il tuo Desktop: il lavoro continua a girare sul tuo computer.

## Prima di iniziare

- **Usa l’ultimo Specrails Desktop.** L’app richiede un Desktop recente. Con uno più vecchio mostra **Update Specrails Desktop**: aggiorna Desktop (**Impostazioni ▸ Aggiornamenti**), poi ricontrolla.
- **Apri l’app.** Sul telefono vai su specrails.dev/companion-app e aggiungila alla schermata Home.
- **Vuoi solo dare un’occhiata?** Apri la demo. Ha dati di esempio e ogni schermata, ma le sue azioni rispondono solo che la demo serve per guardare.

## Associare il telefono

L’associazione usa due codici QR, quindi non devi digitare nulla:

1. Su Desktop, scegli **Companion** nella barra del titolo (apre **Impostazioni ▸ Mobile**). **Attiva** l’accesso mobile e scegli **Associa companion web**. Compare un codice QR.
2. Nell’app sul telefono, scegli **Connect to Desktop** e inquadralo. Il telefono mostra poi un codice QR tutto suo.
3. Su Desktop, premi **Scansiona il codice del telefono** e avvicina il telefono alla fotocamera del computer. Desktop dice **✓ Associato**.

Se una fotocamera non funziona, associa con un codice. Su Desktop scegli **Associa con un codice**: appare un codice di 8 caratteri, valido tre minuti e una sola volta. Sul telefono scegli **Abbina con un codice** e scrivilo. I due schermi mostrano allora lo stesso numero di 4 cifre: controlla che coincidano e premi **Associa** su Desktop. Se il numero su Desktop non è quello mostrato dal telefono, premi **Rifiuta**. Su Windows, consenti Specrails sulle reti private se il firewall lo chiede.

Puoi associare un telefono a più Desktop, per esempio un Mac di lavoro e uno di casa. **Settings ▸ Paired Desktops** nell’app li elenca, e il titolo nella Home passa dall’uno all’altro.

## Orientarsi

- **Il menu.** Tocca il pulsante rotondo in alto a sinistra, oppure scorri verso destra dalla prima schermata. Contiene **Needs you**, i tuoi **Projects**, le missioni **Recents** e **See all**. In fondo ci sono **Settings**, **Search** e **New mission**.
- **Ricerca.** **Search** nel menu trova missioni (titoli e messaggi), spec, esecuzioni, file e progetti, raggruppati per tipo.
- **Indietro e Avanti.** Scorri verso destra per tornare indietro e verso sinistra per andare avanti, come in un browser. La schermata verso cui vai si vede sotto mentre scorri.
- **Home.** **What shall we work on?** Scegli un progetto e sotto di esso un modello, descrivi la missione e invia. Sopra c’è la scheda **Needs you**, che elenca le decisioni che ti aspettano: domande degli agenti e revisioni pronte.

## Cosa puoi fare dal telefono

### Home

**After a Desktop restart.** Se Desktop si è riavviato mentre il lavoro era in corso, una scheda dice cosa è stato interrotto. **Resume missions** mostra prima il costo; **Dismiss** le lascia come sono. Un’esecuzione interrotta si apre in una schermata propria.

### Missioni

In una missione puoi:

- guardare la risposta mentre l’agente la scrive, e cosa sta facendo intanto: sopra la casella del messaggio una pillola dice il passo in corso, e altre aprono il piano e gli agenti, se ci sono;
- inviare un messaggio mentre lavora: aspetta sotto **Queued for the next turn**, dove puoi modificarlo, usare **Steer now** o rimuoverlo. Senza connessione parte da solo appena la connessione torna;
- allegare una foto o un file con **+**;
- decidere le sue schede: creare la spec, assegnarla, costruirla in Intent o su un rail, correggere la CI della PR, rilanciare un’esecuzione fallita oppure decidere lì stesso la consegna (unire, pubblicare la PR, chiedere modifiche o scartare);
- vedere le app avviate dall’agente, con l’indirizzo per aprirle sulla tua rete;
- continuare dopo un limite di utilizzo, oppure mettere in pausa o affidare il suo Intent.

Sotto ogni risposta dell’agente hai **Copy** e **Branch from here**. Un branch è una nuova missione con la conversazione fino a quel punto. Si apre subito, e una riga **Created from** dove termina la cronologia copiata rimanda all’originale. Il menu **…** della missione ha **Branch into a new mission**, **Rename**, **Add to favorites**, **Archive** e **Move to trash** (con **Undo**). I preferiti sono gli stessi che mostra Desktop.

### Board e rail

La barra in fondo a una missione passa tra la chat, **Board** e **Analytics**. **Board** ha due schede, **Specs** e **Rails**.

- **Specs.** Crea spec (rapide, di esplorazione o scritte), modificale, allega una foto, spostale su un rail o eliminale. Una spec mostra il testo completo e i criteri di accettazione.
- **Notes for the next launch.** Su una spec, **Add a note** dice all’agente cosa cambiare la prossima volta che quella spec viene eseguita. Puoi mettere da parte una nota e usarla di nuovo più tardi con **Use again**.
- **Rails.** Ogni rail mostra il suo loop, il motore e le spec, con **Launch** e Cancel. Quando due o più sono pronti, **Launch all rails** li avvia insieme. Prima compare la previsione dei costi di Desktop.

### Esecuzioni

Un’esecuzione si apre con il suo esito: dove si è fermata e perché. Sotto ci sono i modi di recupero di Desktop, e quello consigliato è il primo, con ciò che farà. Per esempio:

- **Continue** riprende dal passaggio fallito con la stessa spec.
- **Continue with an instruction** fa lo stesso, con le tue parole per l’agente.
- **Continue to review** manda subito il lavoro in revisione.
- **Start over** la riesegue dall’inizio.
- Quando il provider ha raggiunto il limite di utilizzo, puoi continuare con un altro provider.

Mentre un’esecuzione è attiva, **Tell the agent** gli invia una nota. La legge al turno successivo, senza fermare l’esecuzione. Puoi anche mettere in pausa e riprendere. Più sotto ci sono costo, durata, modello e passaggi, con un **Summary** e il **Log** completo.

### Needs you e consegne

- **Needs you** raggruppa per progetto tutto ciò che ti aspetta. Da una riga puoi rispondere a una domanda, rivedere le modifiche, creare una pull request in bozza, approvare o rifiutare. Puoi posticipare una riga o segnarla come fatta; Desktop vede lo stesso. **See options** elenca tutto ciò che Desktop offre per quella riga.
- **A delivery's review** mostra cosa è cambiato, come è stato verificato, cosa guardare, l’anteprima del merge, la CI e il diff di ogni file modificato. Poi crei la pull request, unisci, chiedi modifiche con una nota, correggi la CI o scarti.

### Opzioni del progetto

Il menu **…** di un progetto apre **Deliveries**, **Jobs** (la sua cronologia delle esecuzioni), le sue impostazioni, **Code** (i file del progetto) e **Trash**. **Trash** conserva missioni e spec eliminate; **Restore** ne riporta una indietro. L’eliminazione definitiva si fa su Desktop. Dallo stesso menu puoi mettere in pausa o riprendere la coda del progetto.

**Analytics** mostra la spesa in IA e il suo andamento, le esecuzioni, i token, la media per esecuzione e il tasso di errori, per 7, 30 o 90 giorni e per provider.

### Tablet

Su uno schermo largo, le missioni mostrano l’elenco accanto alla conversazione, e due missioni affiancate. Le consegne mostrano i file accanto al diff aperto. Con una tastiera, **⌘↵** invia, **Esc** torna indietro e **⌘1–3** cambiano sezione.

### Chiaro o scuro

**Settings ▸ Appearance ▸ Theme** nell’app ha **System**, **Light** e **Dark**.

## Permessi

Il telefono segue le stesse regole del [server MCP](5-mcp-server.md) di Desktop. **Impostazioni ▸ MCP** su Desktop decide cosa può fare: fare modifiche, spendere denaro in esecuzioni di IA o compiere passi che non si possono annullare. Un’azione disattivata lo dice sul telefono.

Un passo che spende denaro mostra prima il suo costo. Un passo che non si può annullare mostra esattamente cosa farà e aspetta il tuo **Yes**.

In **Impostazioni ▸ Mobile** su Desktop puoi limitare un dispositivo associato ad alcuni progetti. Quel dispositivo mantiene spec, rail, esecuzioni, Needs you e consegne di quei progetti. Le missioni richiedono l’accesso a ogni progetto.

## Fuori dal tuo Wi-Fi

Il telefono parla direttamente con il tuo computer, tramite una connessione cifrata. Le tue missioni, spec e codice non passano mai da un nostro server.

Solo la riconnessione ne usa uno: quando l’app si riapre, il telefono e Desktop si trovano tramite una piccola casella su specrails.dev. Trasporta i dettagli della connessione (indirizzi di rete e identificatori dei dispositivi), che scadono dopo 60 secondi, e nulla sui tuoi progetti.

Sullo stesso Wi-Fi funziona e basta. Fuori casa, metti i due dispositivi sulla stessa rete privata, per esempio con **Tailscale**: installalo sul computer e sul telefono e accedi allo stesso account.

## Risoluzione dei problemi

- **Non si associa o non si riconnette.** Controlla che i due dispositivi siano sullo stesso Wi-Fi o sulla stessa rete privata, e che la rete non isoli i dispositivi tra loro. Assicurati che Desktop sia in esecuzione e che **Impostazioni ▸ Mobile** mostri l’accesso attivo. Poi riapri la schermata di associazione per un nuovo codice QR.
- **Mostra Update Specrails Desktop.** Aggiorna Desktop sul tuo computer, poi ricontrolla.
- **Un’azione dice che è disattivata.** Attivala in **Impostazioni ▸ MCP** di Desktop.
- **Manca un progetto.** Il dispositivo potrebbe essere limitato ad alcuni progetti in **Impostazioni ▸ Mobile** di Desktop.

## Da sapere

- **Solo notifiche locali.** Mentre l’app è aperta, il telefono ti avvisa quando un rail o un loop finisce e quando qualcosa ha bisogno di te. Mentre è chiusa non riceve nulla.
- **Tieni Desktop in esecuzione.** L’app parla con un Desktop in esecuzione. Se il tuo computer va in sospensione o Desktop si chiude, gli aggiornamenti in diretta si fermano finché non torna. [Mantieni il computer attivo](../insights/4-background-processes.md) lo evita.
- **Sul telefono non gira nulla.** Repository, sessioni dei provider ed esecuzioni restano sul tuo computer.
