# Provare le app mobili

Con il plugin Tapflow, Specrails compila la tua app iOS o Android, la apre su un simulatore in una finestra e ti lascia provarla, a te o all’agente. Nulla viene pubblicato o unito.

## Cosa ti serve

**Un Mac con Apple Silicon.** Tapflow non funziona su Windows, Linux o Mac Intel, né per iOS né per Android. Su quei computer la sua scheda in Plugin dice **non disponibile**.

| Per provare su | Ti serve anche |
| --- | --- |
| **iOS Simulator** | Xcode 26 o 27 |
| **Emulatore Android** | L’SDK di Android; la configurazione può installarlo per te |

Funziona con app native iOS e Android, Flutter, React Native ed Expo. Le app girano su simulatori ed emulatori, non su un telefono fisico.

## Configurarlo

1. Apri **Plugin** nella barra laterale sinistra e scegli **Installa** sulla scheda **Tapflow**.
2. Premi **Installa**. La configurazione si esegue in un terminale lì stesso. Rispondi alle sue domande: può chiederti la password del Mac, installare l’SDK di Android o aprire Impostazioni di Sistema.
3. Quando finisce, attiva Tapflow con il suo interruttore.

Attivalo solo mentre provi. **Configura iOS e Android** esegue di nuovo la configurazione.

## Eseguire la tua app

Ci sono tre modi:

- **Dopo una consegna.** La missione mostra una scheda **Prova su dispositivo mobile**. Premi **Prova sul dispositivo**, oppure scegli **iOS**, **Android** o **Entrambe**. **Non ora** la nasconde.
- **In qualsiasi momento.** Apri **Loop**, trova **Prova su dispositivo mobile** e premi **Esegui su un dispositivo…**. Scegli il progetto, cosa provare (**Codice attuale**, **Una consegna in revisione** o **Un branch**), la piattaforma e, se vuoi, il dispositivo. Premi **Esegui sul dispositivo**.
- **Chiedilo all’agente.** In una missione, di’ “esegui l’app sull’iPhone”. Mentre costruisci in [Intent](../missions/6-intent-mode.md), esegue il codice di quell’Intent.

Quando l’app è pronta, il suo dispositivo si apre in una finestra. Usa il mouse come fosse il tuo dito. **Apri** sulla scheda riporta la finestra in primo piano. Circa un minuto dopo che l’hai chiusa, il dispositivo si spegne per liberare memoria.

## Vedere le modifiche in diretta

Dopo che una missione ha lanciato l’app, la scheda mostra come le tue modifiche la raggiungono:

| La tua app | Cosa succede |
| --- | --- |
| **React Native, Expo** | **Fast Refresh**: i file salvati si applicano da soli |
| **Flutter** | **Hot reload**: i file salvati si applicano da soli. **Hot restart** riavvia il codice dell’app |
| **iOS o Android nativo** | Premi **Ricompila** per compilarla e riaprirla sullo stesso dispositivo |

## Guardare dentro l’app

La scheda di un’app in esecuzione ha anche:

- **Log dell'app**: ciò che l’app scrive mentre gira, e i suoi arresti anomali.
- **Controlli del dispositivo**: cambiare la posizione, aprire un link, inviare una push, impostare i permessi, passare da chiaro a scuro e altro. Alcuni valgono per una sola piattaforma, e l’app lo dice.
- **Debug**: CPU e memoria dell’app. Su iOS, anche le sue richieste di rete.

## Eseguire i test

**Esegui i test** sulla scheda esegue i test che il tuo progetto ha già, e i suoi linter. Se qualcosa fallisce, vedi quale test e dove.

L’agente può anche salvare **flussi dell’app**: brevi script che toccano l’app e controllano il risultato. Chiedigliene uno, per esempio “salva un flusso che accede e apre il carrello”. Quando c’è un flusso, **Flow** accanto al campo del messaggio ne esegue uno oppure **Esegui tutti**.

## Se qualcosa va storto

- **Tapflow è disattivato.** Attivalo in **Plugin ▸ Tapflow**.
- **La firma Android non è configurata su questo Mac.** La build richiede un file di firma che non è sul tuo Mac. Scegli **Configura la firma**, oppure **Firma con una chiave temporanea** per provare comunque l’app.
- **Un’app sul dispositivo impedisce l’installazione.** È già installata un’app con un’altra firma. Premi il pulsante **Disinstalla**; i dati di quell’app sull’emulatore vanno persi.
- **Il dispositivo è bloccato.** Aprilo, inserisci il PIN e premi **Esegui di nuovo**.
- **La compilazione fallisce.** **Apri log** mostra ogni passaggio.
