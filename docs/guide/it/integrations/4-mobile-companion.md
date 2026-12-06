# La companion mobile {#mobile-companion}

Specrails Companion è l'app per telefono e tablet del tuo Specrails Desktop. Non è solo una finestra sui tuoi rail: da lì rivedi una consegna e la decidi, rispondi a ciò che ti aspetta, segui una missione mentre l'agente scrive e avvii il lavoro successivo.

## Associare il telefono

L'associazione usa due codici QR, senza digitare nulla:

1. Su Desktop, apri **Impostazioni ▸ Mobile**, attiva l'accesso e scegli **Associa companion web**. Compare un codice QR.
2. Nell'app Companion, scegli **Connetti a Desktop** e inquadralo.
3. Il telefono mostra un secondo codice QR: mostralo alla fotocamera del Mac; Desktop conferma l'associazione.

Puoi associare lo stesso telefono a più Desktop (il Mac del lavoro e quello di casa, per esempio). Nell'app, **Impostazioni ▸ Desktop abbinati** li elenca e il titolo della Home passa dall'uno all'altro.

## Cosa puoi fare dal telefono

- **Oggi.** In cima alla Home: ciò che ti aspetta, ciò che è in corso, ciò che è stato consegnato oggi e la spesa di oggi. Aprilo per i limiti di utilizzo di ogni provider e i tuoi limiti di budget, che puoi impostare da lì.
- **Inbox.** Rispondi alla domanda di un agente, riprendi un'esecuzione in pausa (anche oltre il suo tetto di costo), riprova una fallita, crea una pull request in bozza, approva o rifiuta. Rimanda o segna come fatta una riga: Desktop e l'MCP vedono lo stesso. **Vedi opzioni** elenca tutto ciò che Desktop offre per una riga e che il telefono può eseguire.
- **Consegne.** Leggi la revisione di una consegna (cosa è cambiato, come è stato verificato, cosa guardare, l'anteprima del merge, la CI e il diff di ogni file) e decidi: creare la pull request, integrare, chiedere modifiche con una nota, correggere la CI o scartare. Un passo irreversibile mostra esattamente cosa farà e aspetta il tuo **Sì**.
- **Missioni.** Tutte le tue missioni, di tutti i progetti, con ricerca e preferiti. Segui la risposta mentre l'agente scrive, metti un messaggio in coda o ri-orienta il lavoro in corso, allega una foto, uno screenshot o un file, decidi le schede della missione (creare la spec, assegnarla, costruirla in Intent o su un rail, correggere la CI della PR), continua dopo un limite di utilizzo e metti in pausa o passa il suo Intent. Rinomina, archivia, sposta nel cestino (con Annulla) o segna come preferita — gli stessi preferiti di Desktop.
- **Bacheca e rail.** Crea spec (rapida, esplorando o scritta), modificale (titolo, descrizione, una foto) e spostale; avvia i rail con la previsione di costo di Desktop e segui i loro log in diretta. Un'esecuzione fallita spiega perché si è fermata.
- **Tablet.** Su uno schermo ampio, Missioni mostra l'elenco accanto alla conversazione (e due missioni affiancate), Consegne mostra i file accanto al diff aperto, e la bacheca può mostrare una colonna per stato. Con una tastiera, **⌘↵** invia, **Esc** torna indietro e **⌘1–3** cambia sezione.

## Permessi

Il telefono segue gli stessi interruttori dell'MCP: **Impostazioni ▸ MCP** decide cosa può fare (scrivere, spendere denaro, compiere passi irreversibili). In **Impostazioni ▸ Mobile**, ogni dispositivo associato può essere limitato ad alcuni progetti; missioni e decisioni richiedono tutti i progetti.

## Lontano dal tuo Wi-Fi

Il telefono parla direttamente con il tuo Mac — nulla passa da un servizio cloud. Sullo stesso Wi-Fi funziona e basta. Fuori casa, metti i due dispositivi sulla stessa rete privata con una VPN come **Tailscale**: installala sul Mac e sul telefono, accedi con lo stesso account, e Companion raggiunge il tuo Mac come se fossi a casa.

Se l'associazione o la riconnessione non riescono:

- Verifica che i due dispositivi siano sullo stesso Wi-Fi (o sulla stessa rete Tailscale) e che la rete non isoli i dispositivi tra loro.
- Verifica che Desktop sia aperto e che **Impostazioni ▸ Mobile** mostri l'accesso attivo.
- Riapri la schermata di associazione per ottenere un nuovo codice QR.

## Buono a sapersi

- **Notifiche locali.** Con l'app aperta, il telefono ti avvisa quando un rail o un loop finisce e quando qualcosa ti aspetta. Chiusa, non riceve notifiche push: nulla esce dalla tua rete.
- **Tieni il desktop attivo.** Companion parla con un Desktop in esecuzione; se il tuo Mac va in sospensione o l'app si chiude, gli aggiornamenti in diretta si fermano finché non torna.
