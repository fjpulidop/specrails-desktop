# Rail e job

Hai le tue spec sulla board. È qui che si trasformano in codice. Un **rail** è la corsia che porta una spec attraverso l'intera pipeline — Architect → Developer → Reviewer → Ship — eseguendo veri agenti AI per il tuo progetto. Questa pagina spiega come avviare un rail, l'esecuzione in parallelo e come seguire il lavoro dal vivo mentre accade.

## Cos'è un rail

Immagina lo schermo diviso in due:

```
SpecsBoard (sinistra)       Rail (destra)
─────────────────            ─────────────────
#1 Login flow      ─┐
#2 Webhook retry    │  trascina su
#3 Cost limits      │ ────────────►   Rail 1   ▶ Play
#4 Audit log        │
                    └────────────►   Rail 2   ▶ Play
```

Un rail è una **corsia di esecuzione**. Trascini una scheda spec dalla SpecsBoard su un rail e poi premi **▶ Play**. Nei repository git, il rail avvia la pipeline in un git worktree isolato, così l'IA può modificare file ed eseguire test senza toccare il tuo working tree attivo. Se il progetto non è ancora un repo git, Specrails degrada chiaramente all'esecuzione nella cartella condivisa e ti avvisa che non compariranno né branch né card PR.

Puoi avere diversi rail per organizzare il lavoro in corsie con un nome (una per la feature su cui sei concentrato, un'altra in attesa dietro). I rail sono **dinamici**: il pulsante **+ Aggiungi** nell'header dei Rails crea una nuova corsia (fino a 12 per progetto) e le corsie vuote e inattive si possono eliminare. Ogni rail è ancorato al server, quindi il tuo set di corsie sopravvive ai ricaricamenti ed è visibile al companion mobile e all'agente integrato — l'agente può persino creare un rail da solo quando tutte le corsie sono occupate.

## Avviare un rail su una spec

1. **Trascina una scheda spec** dalla SpecsBoard su un rail. L'ID della spec compare nell'elenco di spec del rail. (Preferisci non trascinare? Usa il popover **Sposta su un rail** sulla scheda spec — mostra un pallino di stato per ogni rail, così non scarichi del lavoro su una corsia già occupata.)
2. **Scegli un Loop** nell'intestazione del rail. Un rail esegue un **Loop** — è il lavoro che svolge. Quello predefinito è il Loop `Implement` integrato; puoi anche scegliere un loop personalizzato — uno costruito da te o aggiunto dalla galleria dei loop (per esempio `Freestyle` o `SDD Quick (OpenSpec)`). Vedi [Il Loop Builder](the-loop-builder).
3. **Premi ▶ Play.**

Tutto qui. Il rail avvia un processo CLI AI nel contesto di esecuzione corretto e dà il via alla pipeline.

### Cosa c'è nell'intestazione di un rail

| Controllo | Cosa fa |
|---------|--------------|
| **Pillola di stato** | `idle`, `running` o `failed`. Non esiste uno stato "completed" separato — un rail torna a `idle` quando il suo job termina senza errori. |
| **Elenco spec** | Gli ID assegnati a questo rail. Trascinane altri dentro, oppure fuori per staccarli. |
| **Selettore Loop** | Il Loop che questo rail esegue — l'`Implement` integrato o un loop personalizzato. Vedi la tabella più sotto. Viene salvato per ogni rail. |
| **Selettore engine** | Quale provider esegue il rail — Claude o Codex. |
| **▶ Play / ■ Stop** | Avvia o annulla. |

### Cosa esegue un rail: i Loop {#rail-loops}

Un rail esegue un **Loop** — la ricetta del lavoro. Un loop è **integrato** e copre il caso più comune; ogni altro loop è un loop personalizzato che aggiungi dalla galleria o costruisci tu:

| Loop integrato | Comando | Cosa fa |
|------|---------|--------------|
| **Implement** | `/specrails:implement` | Un unico job che copre tutte le spec sul rail. Esegue l'intera pipeline Architect → Developer → Reviewer → Ship. L'impostazione predefinita di tutti i giorni. |

**Freestyle** e **SDD Quick (OpenSpec)** non sono più integrati. Sono normali modelli nella galleria dei loop: aggiungine uno da **Loops → Modelli**, pubblica la tua copia e sceglila su un rail come qualsiasi loop personalizzato. L'app non li propone mai da sola, e un rail che era impostato su uno dei due torna a `Implement`. Freestyle richiede un provider con supporto Freestyle (Claude, Codex, Gemini, Kimi o un engine locale).

Per eseguire più spec, metti quelle correlate (fino a 3) su un unico rail — `Implement` le esegue come un solo job aggregato — oppure distribuisci le spec indipendenti su più rail: ogni rail con git gira in parallelo nel proprio worktree isolato.

Anche i loop integrati sono modificabili: modificane uno nel Loop Builder e pubblicalo, e ogni rail che lo sceglie esegue la tua versione (usa **Ripristina originale** per tornare indietro).

Oltre agli integrati, puoi **costruire i tuoi loop** — ripetere un ciclo verify → fix → verify finché un obiettivo non è raggiunto, concatenare comandi shell tra gli AI Step e altro ancora. Quei loop personalizzati compaiono nello stesso selettore Loop. È la prossima grande idea: [Il Loop Builder](the-loop-builder).

## La coda dei job

Ogni volta che premi Play, l'esecuzione del rail diventa un **job**. La regola più importante da fare propria:

> **I rail girano in parallelo.** Ogni lancio supportato da git isola il proprio lavoro in un worktree git per spec, quindi più rail possono girare contemporaneamente nello stesso progetto senza pestarsi i piedi. Il lavoro nuovo termina in una card di decisione **In revisione**, dove puoi creare una draft PR o scartarlo; il lavoro di follow-up per una spec che ha già una PR aperta continua il branch di quella PR invece di ripartire dal ramo di integrazione.

Vuoi far partire tutto insieme? Il pulsante **Lancia tutti** nell'header dei Rails avvia in un colpo solo tutte le corsie pronte, dopo un'unica conferma che inquadra il costo totale (N rail × spesa IA). I rail vuoti, già in esecuzione o in attesa di una decisione PR vengono saltati e riportati in un toast di riepilogo compatto. L'agente integrato ha lo stesso potere tramite `specrails_rails(launch_all)` — e crea un rail nuovo quando non esiste una corsia libera.

Mentre la finestra **Launch all** è aperta, Specrails prepara già in background fino a tre worktree, così i rail partono prima quando confermi; un avvio senza nulla di pronto riempie il suo worktree mentre esegue il fetch. Il tuo hook Git `post-checkout` viene comunque eseguito una volta per ogni nuovo worktree. Chiudendo la finestra senza avviare, ciò che era stato preparato viene scartato.

I progetti senza git non hanno isolamento worktree né continuazione di PR. Possono comunque essere eseguiti, ma il rail scrive direttamente nella cartella condivisa del progetto e il risultato si accetta o si ripristina manualmente dalla board delle spec.

Non c'è una manopola globale di concorrenza da regolare. L'unico freno automatico è basato sul budget: se hai impostato un budget giornaliero (di progetto o per tutta l'app), la coda si mette automaticamente in pausa quando la spesa della giornata raggiunge il limite.

## Seguire l'esecuzione

Trovi ogni job in **Job**, nella barra laterale destra del progetto — un elenco di schede, dalla più recente. Ogni scheda mostra un badge di stato, il badge del profilo, un badge di priorità, la durata, il costo e il comando avviato. Sopra l'elenco:

- **Chip di filtro per stato** — mostra solo i job in un determinato stato.
- **Filtro per intervallo di date** — restringi a una finestra temporale.
- **Confronta** — scegli due job e visualizzali fianco a fianco.

Clicca su una scheda qualsiasi per aprire la **vista Dettaglio job**, dove vivono il log in streaming in tempo reale e le metriche live — e dove, sui job Claude, un composer di chat ti permette di **fare domande all'agente in esecuzione o orientarlo a metà corsa** senza fermare nulla. È la pagina successiva: [La vista Dettaglio job](the-job-detail-view).

## Annullare un job

Clicca su **■ Stop** nell'intestazione del rail. L'app invia `SIGTERM` al sottoprocesso, attende **5 secondi** un'uscita pulita e poi gli invia `SIGKILL`. Niente resta avviato a metà.

## Fermare tutto

Se qualcosa sembra non andare:

- **Un solo rail** — clicca su **■ Stop** nella sua intestazione.
- **Pausa automatica sul budget** — imposta un budget giornaliero e la coda si mette in pausa da sola quando la spesa della giornata raggiunge il limite.
- **Tutto** — chiudi l'app desktop, oppure esegui `specrails-desktop stop`.

## Integrare in locale con modifiche non committate

**Integra in locale** unisce una consegna approvata nel tuo branch di integrazione (ad esempio `main`) su questo computer, senza PR. Non serve un checkout pulito:

- Le modifiche non committate che non toccano i file consegnati restano dove sono.
- Se le tue modifiche toccano gli stessi file, Specrails le salva in un git stash chiamato `specrails: before integrating #N (…)`, integra e le rimette al loro posto. La notifica dice *Ho salvato le tue modifiche locali, integrato #N e le ho ripristinate.*
- Se rimetterle va in conflitto con il codice integrato, Specrails lascia il branch esattamente come integrato e **conserva lo stash**: non si perde nulla. La scheda mostra *Le tue modifiche locali sono salvate in uno stash* con i file in conflitto, **Ripristina le mie modifiche** (nuovo tentativo, ad esempio dopo aver cambiato il codice) e il nome dello stash da copiare. Poi Specrails le ripristina da solo su un nuovo branch `specrails/restore-local-<id>` in un worktree separato: se lì si applicano senza conflitti, fa commit; altrimenti un risolutore di conflitti IA lavora solo dentro quel worktree, mantenendo la tua intenzione e il codice integrato, e Specrails fa commit del risultato. La scheda elenca i file ripristinati; **Riportale su <branch>** le porta sul tuo branch (solo allora lo stash viene eliminato) e **Scarta il branch ripristinato** rimuove il branch e conserva lo stash. Una missione viene solo informata; non deve mai eseguire nulla. Le skill e i comandi OpenSpec generati da Specrails (ad esempio `.claude/skills/openspec-*/SKILL.md`) non contano come tue modifiche: in caso di conflitto mantengono la versione integrata.
- I file ignorati non vengono mai messi nello stash: se uno di essi entra in conflitto con la consegna, Specrails ti chiede di spostarlo prima.
- Se l'app si ferma tra il salvataggio e il ripristino, ripristina le tue modifiche alla successiva apertura del progetto (solo se è ancora attivo lo stesso branch).

## Lavorare con un ramo di integrazione {#integration-branch}

Ogni repository può avere un ramo di integrazione, per esempio `staging` (**Impostazioni del progetto → Generale → Repository e cartelle**). I nuovi rail e le nuove missioni partono da lì, e **Integra in locale** unisce in quel ramo.

- **Il nuovo lavoro parte dalla versione più recente.** Specrails esegue prima il `fetch` di `origin`. Se il tuo ramo locale ha commit integrati che `origin` non ha ancora, il nuovo lavoro parte dal ramo locale e include quindi ciò che hai integrato ma non ancora inviato. Se ciascun lato ha commit che mancano all’altro, parte dal ramo locale e registra un avviso: esegui `pull` per includere gli altri.
- **Esegui il push dopo l’integrazione locale** (nelle impostazioni del repository) fa sì che **Integra in locale** esegua anche il push del ramo di integrazione su `origin`, così anche altre persone e altri computer partono da lì. Il push non è mai forzato: se `origin` è andato avanti, l’integrazione resta su questo computer, e la notifica e la scheda indicano che il push non è riuscito, con il comando per completarlo. Disattivato per impostazione predefinita. Da un agente: `specrails_projects` `repository_update` con `options.pushAfterLocalMerge`.
- **Rimettersi in pari dopo una release.** Con questa opzione, **Integra in locale** porta prima avanti il tuo ramo di integrazione locale quando `origin` è andato avanti e il tuo ramo è solo indietro (per esempio dopo che una release ha riportato `main` in `staging`), così l’integrazione parte da lì e il push va a buon fine. Non fa mai merge né forza: un ramo con commit propri non inviati, o modifiche non committate che l’avanzamento sovrascriverebbe, restano come sono e il push lo segnala.

## Previsione di tempo e costo {#launch-forecast}

Prima di premere Avvia, un rail può mostrare quanto durano di solito le esecuzioni come questa e, quando ha senso, quanto costano di solito, ad esempio *Di solito 6–9 min · $2–4 per esecuzioni come questa*.

L’intervallo è la metà centrale della tua cronologia: dal 25º al 75º percentile delle esecuzioni completate in questo progetto con lo stesso loop o comando e lo stesso motore. Servono almeno 5 esecuzioni confrontabili. Fino ad allora la riga dice *Cronologia ancora insufficiente* invece di tirare a indovinare. Contano solo i costi comunicati dal provider; i costi stimati restano fuori. È una stima, mai un addebito.

L’importo in dollari compare solo quando si sa che il motore fattura a consumo (per esempio con una chiave API). Con un piano in abbonamento, o finché la modalità di fatturazione non è nota, compare solo il tempo. Se il rail contiene più spec, l’intervallo vale per una spec e lo dice con *(per spec)*. Se la spesa di oggi più il limite alto dell’intervallo potesse raggiungere il tuo budget giornaliero, la riga aggiunge *Potrebbe fermarsi al budget* con un link alle impostazioni del budget. Se il budget di oggi è già esaurito, Avvia chiede prima una conferma, perché l’esecuzione resterebbe in pausa fino al ripristino.


## Limiti d'uso {#usage-limits}

I piani in abbonamento limitano quanto puoi usare in una finestra di 5 ore e in una settimanale. L'app legge quel limite dal provider mentre le tue run lavorano, quindi conosce l'ora esatta in cui una finestra si azzera invece di indovinarla dal testo del provider.

- **Barra di stato.** L'indicatore d'uso mostra il provider più vicino al suo limite; diventa ambra all'80% di una finestra e rosso al 90%, con il nome del provider. Impostazioni ▸ Utilizzo abbonamenti mostra le stesse cifre. Quando il provider rifiuta le richieste mostra *limite · si azzera 15:00*, e una notifica lo dice una volta (categoria **Limiti di spesa** in Impostazioni ▸ Notifiche).
- **Controlli prima del lancio.** **Lancia tutti** controlla in un paio di secondi: lo spazio libero dove vivono i worktree (rifiuta sotto 1 GB e avvisa sotto 5 GB), se ogni motore e GitHub hanno l'accesso e quanta quota resta. Lanciare N rail in una finestra all'80% o oltre, o in una rifiutata, mostra un avviso con l'ora di azzeramento. Un controllo non superato blocca il lancio finché non lo risolvi.
- **In pausa al limite.** Quando una run raggiunge il limite si mette in pausa invece di fallire. Riprende da sola all'azzeramento e ripete il passaggio rifiutato dal provider. Disattivalo per una run con **Non riprendere da sola**, riprendila subito con **Riprendi ora** oppure, per un loop i cui passaggi esegue l'app, **Continua ora con** un altro provider; il nuovo provider riceve quanto fatto finora come contesto, mai come istruzioni. La pausa sopravvive a un riavvio. Una run non parte mai mentre il computer dorme: aspetta che sia sveglio da due minuti.
- **Missioni.** Un turno di missione che raggiunge il limite lascia una scheda con l'ora di azzeramento. Non continua mai da solo: scegli **Continua alle 15:00** o **Continua ora con** un altro provider.

Dopo tre rifiuti di fila la run si ferma con il messaggio del provider, come prima.

## Dove andare ora

- [Il Loop Builder](the-loop-builder) — cosa esegue un rail e come costruire i tuoi loop.
- [La vista Dettaglio job](the-job-detail-view) — fasi, metriche live, schede ticket.
- [Scegliere un engine per ogni rail](picking-an-engine-per-rail) — Claude o Codex.
