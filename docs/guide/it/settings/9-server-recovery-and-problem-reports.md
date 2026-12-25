# Se il server locale si arresta {#server-recovery}

Specrails esegue un piccolo server sul tuo computer che tiene in funzione i tuoi progetti, missioni, Spec e terminali. L’app desktop lo sorveglia e lo riavvia se si arresta.

## Cosa succede quando il server si arresta

- **Specrails lo riavvia per te.** Il server torna sullo stesso indirizzo e le finestre aperte si riconnettono da sole; la barra di stato mostra **Riconnessione…** per qualche secondo.
- **Un banner spiega cosa è successo**: quando il server si è arrestato e perché (un codice di uscita o un segnale). Un turno di missione in corso in quel momento potrebbe essere stato interrotto: controllalo e invia di nuovo se serve. Le Spec costruite da sole riprendono da sole.
- **Al massimo tre riavvii al minuto.** Se il server continua ad arrestarsi, Specrails smette di riavviarlo per non nascondere un problema, e mostra una finestra di dialogo, in inglese. Scegli **Try again** per avviarlo subito, oppure esci e riapri Specrails. I tuoi progetti salvati restano sul disco.
- **Anche l’avvio successivo lo spiega.** Se Specrails è stato chiuso mentre il server era fermo, il banner compare la volta successiva che lo apri.

Scegli **Ignora** sul banner una volta che l’hai letto; non comparirà più per quegli arresti.

## Segnalare un problema {#report-a-problem}

**Segnala un problema** salva uno ZIP sul tuo computer che aiuta qualcuno a capire cosa è andato storto. Non viene caricato nulla: decidi tu se condividerlo, e con chi.

Aprilo da:

- **Segnala un problema** sul banner,
- **Impostazioni ▸ Info ▸ Segnala un problema**,
- la palette dei comandi (**⌘K**), scrivendo *segnala un problema*.

Prima di salvare, la finestra elenca ogni file della segnalazione e ne mostra il contenuto. Lo ZIP contiene esattamente ciò che vedi:

| File | Contenuto |
| --- | --- |
| `README.txt` | Cos’è la segnalazione e cosa contiene ogni file |
| `system.json` | Versioni dell’app e di Core, sistema operativo, memoria |
| `settings.json` | Impostazioni dell’app, senza token, chiavi, password, valori d’ambiente o intestazioni |
| `server.log` | Output del server in esecuzione da quando è partito |
| `sidecar-stderr.log` | Output di errore recente del server, comprese le esecuzioni precedenti che si sono arrestate (app desktop) |
| `desktop.log` | Quando il server è partito, si è arrestato ed è stato riavviato (app desktop) |
| `crashes.json` | Ogni arresto inatteso, con le sue ultime righe di errore |
| `stalls.json` | I momenti in cui il server non rispondeva |

Token, chiavi API, password, chiavi private e credenziali negli URL vengono sostituiti con `***` o `[REDACTED]`, e la tua cartella home viene mostrata come `~`. Leggi comunque i file prima di condividerli: può ancora comparire il nome di un progetto o di un file che consideri privato.

## Reattività {#responsiveness}

Il popover **Risorse dell'app** nella barra di stato mostra anche **Reattività**: quanti rallentamenti ci sono stati (momenti di 200 ms o più in cui l’app non poteva rispondere), il più lungo e quando è avvenuto l’ultimo. Rallentamenti lunghi e frequenti meritano una segnalazione, che include il dettaglio tecnico.
