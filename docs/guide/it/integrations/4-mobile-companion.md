# La companion mobile {#mobile-companion}

Specrails Companion è l'app per telefono e tablet del tuo Specrails Desktop. Da lì decidi le consegne, rispondi a ciò che ti aspetta, segui e guidi le missioni mentre l'agente scrive, recuperi le esecuzioni e avvii il lavoro successivo. È un telecomando per il tuo Desktop: il lavoro continua a girare sul tuo computer.

## Prima di iniziare

- **Usa l'ultimo Specrails Desktop.** L'app richiede un Desktop recente. Con uno più vecchio mostra **Aggiorna Specrails Desktop**: aggiorna Desktop (**Impostazioni ▸ Aggiornamenti**) e poi controlla di nuovo.
- **Apri l'app.** Sul telefono vai su specrails.dev/companion-app e aggiungila alla schermata Home.
- **Vuoi solo dare un'occhiata?** Apri la demo. Ha dati di esempio e tutte le schermate, ma le sue azioni rispondono soltanto che la demo serve per guardare.

## Associare il telefono

L'associazione usa due codici QR, quindi non devi digitare nulla:

1. Su Desktop apri **Impostazioni ▸ Mobile**, attiva l'accesso e scegli **Associa companion web**. Compare un codice QR.
2. Nell'app scegli **Connetti a Desktop** e inquadralo.
3. Il telefono mostra un secondo codice QR. Mostralo alla fotocamera del Mac e Desktop conferma l'associazione.

Puoi associare un telefono a più Desktop, per esempio il Mac dell'ufficio e quello di casa. Nell'app, **Impostazioni ▸ Desktop abbinati** li elenca, e il titolo della Home passa dall'uno all'altro.

## Orientarsi nell'app

- **Il menu.** Tocca il pulsante rotondo in alto a sinistra, oppure scorri verso destra nella prima schermata. Contiene **Serve la tua decisione**, i tuoi **Progetti**, le missioni **Recenti** e **Vedi tutto**. In basso ci sono **Impostazioni**, **Cerca** e **Nuova missione**.
- **Cerca.** **Cerca**, nel menu, trova missioni (titoli e messaggi), spec, esecuzioni, file e progetti, raggruppati per tipo.
- **Indietro e Avanti.** Scorri verso destra per tornare indietro e verso sinistra per andare avanti, come in un browser. Mentre scorri, la schermata di arrivo compare sotto.
- **Home.** **Su cosa lavoriamo?** Scegli sotto un progetto e un modello, descrivi la missione e inviala. Sopra, la scheda **Serve la tua decisione** elenca le decisioni in attesa: domande degli agenti e revisioni pronte.

## Cosa puoi fare dal telefono

### Home

**Dopo un riavvio di Desktop.** Se Desktop si è riavviato mentre c'era lavoro in corso, una scheda dice cosa si è interrotto. **Riprendi le missioni** mostra prima il costo; **Chiudi** le lascia come sono. Un'esecuzione interrotta si apre nella sua schermata.

### Missioni

In una missione puoi:

- vedere la risposta mentre l'agente la scrive;
- inviare un messaggio mentre lavora: resta in **In coda per il prossimo turno**, dove puoi modificarlo, **Guida ora** o rimuoverlo;
- allegare una foto o un file con **+**;
- decidere le sue schede: creare la spec, assegnarla, costruirla in Intent o su un rail, oppure correggere la CI della PR;
- vedere le app avviate dall'agente, con l'indirizzo per aprirle nella tua rete;
- continuare dopo un limite di utilizzo, oppure mettere in pausa o passare di mano il suo Intent.

Sotto ogni risposta dell'agente trovi **Copia** e **Dirama da qui**. Una diramazione è una nuova missione con la conversazione fino a quel punto. Si apre subito, e una riga **Creata da**, dove finisce la cronologia copiata, rimanda all'originale. Il menu **…** della missione offre **Dirama in una nuova missione**, **Rinomina**, **Aggiungi ai preferiti**, **Archivia** e **Sposta nel cestino** (con **Annulla**). I preferiti sono gli stessi di Desktop.

### Board e rail

La barra in fondo a una missione passa dalla chat a **Board** e **Statistiche**. **Board** ha due schede, **Spec** e **Rail**.

- **Spec.** Crea spec (rapida, esplorativa o scritta), modificale, allega una foto, spostale su un rail o eliminale. Una spec mostra il testo completo e i criteri di accettazione.
- **Note per il prossimo avvio.** In una spec, **Aggiungi una nota** dice all'agente cosa cambiare la prossima volta che quella spec viene eseguita. Puoi mettere da parte una nota e poi **Usa di nuovo**.
- **Rail.** Ogni rail mostra il suo loop, il motore e le spec, con **Avvia** e Annulla. Quando due o più sono pronti, **Avvia tutti i N rail** li fa partire insieme. Prima vedi la stima dei costi di Desktop.

### Esecuzioni

Un'esecuzione si apre con il suo esito: dove si è fermata e perché. Sotto ci sono i modi di recuperarla proposti da Desktop; quello consigliato viene per primo, con ciò che farà. Per esempio:

- **Continua** riparte dal passaggio fallito con la stessa spec.
- **Continua con un'istruzione** fa lo stesso, con le tue parole per l'agente.
- **Prosegui alla revisione** manda subito il lavoro in revisione.
- **Ricomincia da capo** la esegue di nuovo dall'inizio.
- Se il provider ha raggiunto il limite di utilizzo, puoi continuare con un altro provider.

Mentre un'esecuzione è in corso, **Di' all'agente** gli invia una nota. La legge al turno successivo, senza fermare l'esecuzione. Puoi anche metterla in pausa e riprenderla. Sotto trovi costo, durata, modello e passaggi, con un **Riepilogo** e il **Log** completo.

### Ciò che ti aspetta e le consegne

- **Serve la tua decisione** raggruppa per progetto tutto ciò che ti aspetta. Da una riga puoi rispondere a una domanda, rivedere le modifiche, creare una pull request in bozza, approvare o rifiutare. Puoi posticipare una riga o segnarla come fatta; Desktop vede lo stesso. **Vedi opzioni** elenca tutto ciò che Desktop offre per quella riga.
- **La revisione di una consegna** mostra cosa è cambiato, come è stato verificato, cosa guardare, l'anteprima del merge, la CI e il diff di ogni file modificato. Poi crei la pull request, fai il merge, chiedi modifiche con una nota, correggi la CI o scarti.

### Opzioni del progetto

Il menu **…** di un progetto apre **Consegne**, **Esecuzioni** (la cronologia), le impostazioni del progetto, **Codice** (i file del progetto) e **Cestino**. Il **Cestino** conserva missioni e spec eliminate; **Ripristina** ne recupera una. L'eliminazione definitiva si fa su Desktop. Dallo stesso menu puoi mettere in pausa o riprendere la coda del progetto.

**Statistiche** mostra la spesa per l'IA e il suo andamento, le esecuzioni, i token, la media per esecuzione e il tasso di errore, per 7, 30 o 90 giorni e per provider.

### Tablet

Su uno schermo ampio, le missioni mostrano l'elenco accanto alla conversazione, e due missioni affiancate. Le consegne mostrano i file accanto al diff aperto. Con la tastiera, **⌘↵** invia, **Esc** torna indietro e **⌘1–3** cambia sezione.

## Permessi

Il telefono segue le stesse regole del server MCP di Desktop. **Impostazioni ▸ MCP** su Desktop decide cosa può fare: apportare modifiche, spendere denaro in esecuzioni di IA o compiere passi irreversibili. Un'azione disattivata lo segnala sul telefono.

Un passo che costa denaro mostra prima il costo. Un passo irreversibile mostra esattamente cosa farà e attende il tuo **Sì**.

In **Impostazioni ▸ Mobile** su Desktop puoi limitare un dispositivo associato ad alcuni progetti. Quel dispositivo mantiene spec, rail, esecuzioni, ciò che ti aspetta e consegne di quei progetti. Le missioni richiedono l'accesso a tutti i progetti.

## Lontano dal tuo Wi-Fi

Il telefono parla direttamente con il tuo Mac, tramite una connessione cifrata; nulla passa da un servizio cloud. Sulla stessa Wi-Fi funziona e basta.

Fuori casa, metti i due dispositivi sulla stessa rete privata, per esempio con **Tailscale**: installalo sul Mac e sul telefono e accedi con lo stesso account. L'app raggiunge così il Mac come se fossi a casa.

## Se qualcosa non va

- **L'associazione o la riconnessione non riesce.** Controlla che i due dispositivi siano sulla stessa Wi-Fi o sulla stessa rete privata, e che la rete non isoli i dispositivi tra loro. Verifica che Desktop sia aperto e che **Impostazioni ▸ Mobile** mostri l'accesso attivo. Poi riapri la schermata di associazione per un QR nuovo.
- **Compare Aggiorna Specrails Desktop.** Aggiorna Desktop sul computer e poi controlla di nuovo.
- **Un'azione dice di essere disattivata.** Attivala in **Impostazioni ▸ MCP** su Desktop.
- **Manca un progetto.** Il dispositivo potrebbe essere limitato ad alcuni progetti in **Impostazioni ▸ Mobile** su Desktop.

## Buono a sapersi

- **Solo notifiche locali.** Con l'app aperta, il telefono ti avvisa quando un rail o un loop finisce e quando qualcosa ti aspetta. Da chiusa non riceve nulla.
- **Tieni Desktop acceso.** L'app parla con un Desktop in esecuzione. Se il Mac va in stop o Desktop si chiude, gli aggiornamenti dal vivo si fermano finché non torna.
- **Sul telefono non gira nulla.** Repository, sessioni dei provider ed esecuzioni restano sul tuo computer.
