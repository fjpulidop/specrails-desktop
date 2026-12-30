# Profili nel cloud {#cloud-profiles}

Un profilo nel cloud tiene aggiornati su tutti i tuoi computer i progetti che scegli, e ti permette di seguirli dal telefono. È facoltativo: senza, Specrails non richiede nessun account e i tuoi progetti restano su questo computer.

## Scegliere quali progetti vedere

Il menu a sinistra nella barra del titolo li mostra per profilo:

- **Locale**: i progetti che sono solo su questo computer.
- **I tuoi profili nel cloud**, con il loro nome. Ognuno riunisce progetti che stanno insieme, come quelli del lavoro, di casa o di un cliente.
- **Tutti**: tutti i progetti insieme.

Sotto ogni profilo c’è scritto a che punto è: **Aggiornato**, **In aggiornamento**, **Nessuna connessione** o **Richiede la tua attenzione**.

## Cosa va nel cloud e cosa no {#what-travels}

Specrails Cloud tiene una copia di ciò che c’è nei tuoi profili. Viene cifrata sul tuo computer prima di uscirne, e possono leggerla solo i computer e i telefoni che fai entrare. Il server no.

Cosa ci va, per ogni progetto che metti in un profilo:

- Il suo nome e l’indirizzo dei suoi repository, perché un altro computer possa aprirlo.
- Le sue Spec e le sue catene, con la loro cronologia e a che punto è ogni costruzione.
- Le sue missioni, con tutto ciò che è stato detto, il loro tempo e la loro spesa.
- Le sue impostazioni, regole e istruzioni. Tutto parte così com’è scritto, compresi i comandi di verifica e i messaggi: non metterci segreti.
- Quanto ci spende ogni computer, sommato per giorno.

Ci vanno anche le tue preferenze dell’app, come il tema, la lingua e i limiti di spesa.

Cosa non ci va:

- **Il tuo codice.** Vive nel tuo repository e passa da un computer all’altro con Git, come sempre. Ciò che una missione ne cita va con i suoi messaggi.
- **Le tue chiavi e i tuoi accessi** a Claude, Codex e agli altri provider, e i valori delle variabili d’ambiente. Delle variabili ci vanno solo i nomi.
- **I file allegati.** Di quelli di una missione, gli altri computer vedono i nomi; di quelli di una Spec, niente. Il telefono può chiedere le immagini di una missione: il computer che le ha le invia cifrate, e vengono cancellate dal cloud quando arrivano o, al massimo, entro un’ora.
- **Ciò che mostrano a schermo i tuoi controlli e le tue prove.** Gli altri computer vedono se sono passati.
- **I progetti in Locale** e le missioni senza progetto.

## Iniziare

1. Apri **Impostazioni ▸ Profili** e scegli **Accedi con GitHub**. Si apre il browser per completare l’accesso. GitHub dice a Specrails solo chi sei: non gli dà accesso ai tuoi repository.
2. Scegli **Nuovo profilo…** e dagli un nome.
3. Nel nuovo profilo, scegli **Sposta qui un progetto…**. La finestra dice cosa va e cosa resta. **Sposta nel profilo** lo mette lì.
4. Crea il tuo codice di recupero, come spiega la sezione seguente.

Specrails Cloud non è ancora aperto a tutti: per ora possono accedere solo gli account GitHub invitati. Se il tuo non lo è, Specrails te lo dice e continua a lavorare su questo computer come prima.

## Conservare un codice di recupero {#recovery-code}

In **Impostazioni ▸ Profili**, sotto **Codice di recupero**, scegli **Crea un codice**. Conservalo dove tieni le tue password, poi scegli **L’ho conservato**: da quel momento non viene più mostrato.

Il codice apre i tuoi profili su un computer nuovo se perdi tutti gli altri. Senza, e se non ti resta nessuno dei tuoi computer, lì non può aprirli nessuno, nemmeno noi.

## Aggiungere un altro computer {#second-computer}

1. Sul computer nuovo, apri **Impostazioni ▸ Profili** e accedi con lo stesso account GitHub. Ti mostra delle lettere.
2. Su un computer che è già dentro, apri **Impostazioni ▸ Profili**. Anche sotto **Un computer vuole entrare** ci sono delle lettere.
3. Confrontale. Se sono uguali, scegli **Sono le stesse** sul computer nuovo e poi **Sono le stesse: fallo entrare** sull’altro. Se non lo sono, non proseguire: qualcuno potrebbe essersi messo in mezzo.

Se non hai più un altro computer, scegli **Usa il codice di recupero** su quello nuovo e scrivi il tuo codice.

Ora il computer nuovo ha i tuoi profili: può leggerli tutti, e modificarli. La pagina seguente spiega come [aprire lì i loro progetti](2-several-computers.md).

## Da sapere

- **Nel cloud non si costruisce nulla.** I tuoi agenti continuano a lavorare sui tuoi computer, con i tuoi provider. Un computer spento, in sospensione o con Specrails chiuso non costruisce nulla.
- **Le tue cartelle restano dove sono.** Spostare un progetto in un profilo non sposta nessun file del tuo codice.
- **Un profilo è solo tuo.** Unisce i tuoi computer e i tuoi telefoni. Non condivide un progetto con altre persone: per quello c’è sempre Git.
- **Lo spazio è limitato**: 20 profili, 20 computer e 5 telefoni, con 50 MB in ogni profilo e 100 MB in tutto. Se le missioni di un progetto non ci stanno tutte, quelle in cui non si dice nulla da più tempo restano sul loro computer, e Specrails te lo dice.
