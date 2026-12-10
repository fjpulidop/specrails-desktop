# Ricerca, inbox e bacheca live

Tre posti ti aiutano a tenere d’occhio più progetti insieme: la palette dei comandi trova cose ed esegue azioni, l’inbox **Da gestire** elenca ciò che aspetta te, e la bacheca live mostra ogni esecuzione in un’unica vista.

## Cerca e agisci con ⌘K

Premi **Cmd+K** (**Ctrl+K** su Windows e Linux). Con il campo vuoto, **Riprendi** elenca le missioni e i job più recenti; **Cmd/Ctrl+1** a **6** ne apre uno direttamente. Scrivi per cercare tra missioni, progetti, spec e job recenti, oppure inizia con un prefisso per cercare in una sola fonte:

| Prefisso | Cerca |
| --- | --- |
| `#` | Spec del progetto aperto; `#12` trova la spec 12 |
| `@` | Missioni, per titolo e contenuto della conversazione |
| `/` | Impostazioni di Desktop e del progetto, aperte nel blocco giusto |
| `f:` | File del progetto aperto |
| `log:` | Un indice compatto dei log dei job: comandi, nomi dei loop, fasi e diagnosi degli errori |
| `?` | Pagine e titoli di questa guida |
| `>` | Azioni: nuova spec, lancia o sposta una spec, apri la sua revisione, affida o metti in pausa un Intent, cambia tema o modalità, esegui un loop, annulla e altro |

La ricerca ignora maiuscole e accenti. Le azioni compaiono solo dove funzionano e ognuna mostra la sua scorciatoia da tastiera.

## Rispondere all’inbox {#inbox}

Il pulsante **Inbox** nella barra del titolo (**Cmd+Shift+I**, **Ctrl+Alt+I** su Windows e Linux) apre **Da gestire**: revisioni pronte da decidere, domande a cui un agente aspetta risposta, esecuzioni fallite o bloccate, esecuzioni in pausa a un limite di spesa, aggiornamenti Jira che non si sono sincronizzati, milestone in pausa e schede di missione in attesa di una tua decisione, raggruppate per progetto.

Ogni riga ha un pulsante principale, come **Apri revisione**, **Rispondi**, **Riprendi**, **Riprova** o **Aumenta limite**. **Altre azioni** offre **Posticipa di 1 ora**, **Posticipa a domani**, **Fatto**, **Segna come letto** o **Segna come non letto**, e il silenziamento del progetto. Un elemento posticipato o completato torna da solo se il suo stato cambia.

## Guardare ogni esecuzione sulla bacheca live {#live-board}

Apri la **Bacheca live** dalla barra del titolo o con **Cmd+Shift+B** (**Ctrl+Shift+B**). **Per stato** mostra **Richiede attenzione** (gli stessi elementi e lo stesso conteggio dell’inbox), **In corso** e **Completato oggi**; **Per missione** raggruppa le esecuzioni sotto la missione che le ha lanciate. Ogni scheda mostra lo stato dell’esecuzione, il passaggio, il motore, il tempo trascorso, il costo se noto e la stessa azione principale dell’inbox. Il costo di un’esecuzione è segnato con **~** quando è una stima. Filtra per progetto, tipo o motore. Nell’app nativa la bacheca si apre in una finestra propria, così puoi tenerla su un secondo schermo.

## Scegliere le notifiche {#attention}

Specrails ti avvisa quando qualcosa ha bisogno di te. Come lo fa dipende da dove ti trovi:

- **Lontano dall’app**: una notifica di sistema.
- **Nell’app, altrove**: un piccolo avviso a comparsa.
- **Lo stai già guardando**: niente. Fa eccezione un’esecuzione bloccata: ti avvisa sempre.

In **Impostazioni ▸ Notifiche**, **Avvisami** attiva o disattiva tutto. Sotto **Avvisami per**, scegli cosa vuoi sentire:

| Categoria | Ti avvisa quando |
| --- | --- |
| **Domande e risposte** | Un agente aspetta la tua risposta, o una missione ha risposto |
| **Revisioni pronte** | Una consegna o una pull request aspetta la tua decisione |
| **Errori** | Un’esecuzione è fallita, è stata bloccata o si è fermata |
| **Limiti di spesa** | Un’esecuzione si è fermata a un limite di spesa o al limite di utilizzo del provider |
| **Job completati** | Un job è finito mentre eri lontano dall’app |

Puoi anche aggiungere un suono, nascondere il **Badge del Dock** (quanti elementi dell’inbox non hai ancora visto) o disattivare un progetto. Gli elementi di un progetto silenziato compaiono comunque nell’inbox.
