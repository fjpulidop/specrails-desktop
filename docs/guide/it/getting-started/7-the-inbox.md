# Da gestire {#inbox}

Il pulsante **Da gestire** nella barra del titolo (**Cmd+Shift+I**, **Ctrl+Alt+I** su Windows e Linux) apre **Da gestire**: tutto ciò che, in ogni progetto, aspetta te. Lì nulla si muove finché non rispondi.

## Cosa elenca

| Elemento | Cosa ti aspetta |
| --- | --- |
| **Un Intent attende il tuo via libera**, **Una domanda ti aspetta** | Un Intent, o un intero piano, è stato letto e aspetta il tuo sì, o una risposta che solo tu puoi dare |
| **Non è riuscita a partire** | Hai detto sì alla costruzione di una Spec o di un piano, e qualcosa le ha impedito di partire. La riga dice che cosa |
| **Spec fermata** | Una Spec costruita da sola si è fermata, e dice quale regola l’ha fermata. Riprendila dal vivo, rilanciala con più margine o scartala |
| **Richiesta modifica di un criterio** | L’agente chiede di aggiungere, modificare o ritirare un criterio. Accetta o rifiuta |
| **Pronto: attende il tuo via libera** | Una Spec costruita dal vivo ha superato ogni controllo e aspetta il tuo via libera per la consegna |
| **Rilievi della revisione lo bloccano ancora** | Le revisioni si sono esaurite con rilievi che bloccano. Consegna con i rilievi in vista, oppure continua a lavorare |
| **Piano completato** | Tutte le Spec di un [piano](../building/4-chains.md) sono costruite e ciò che hanno consegnato non è ancora unito. Ti viene detto una volta sola, per tutto il piano. Aprilo per vedere che cosa è stato costruito e unirlo |
| **Catena in attesa di una Spec fermata**, **Catena trattenuta** | Una [catena](../building/4-chains.md) non può andare avanti finché non agisci |
| **Non la costruisce più nessuno** | Il computer che stava costruendo una Spec o una catena non è più uno dei tuoi. Puoi [continuarla su questo](../cloud/2-several-computers.md#continue-here) |
| **Lavoro in pausa** | Un limite di spesa è esaurito: i rail aspettano finché non si azzera o non lo aumenti. Vedi [limiti di spesa](../insights/1-spend-and-limits.md#daily-budget) |
| **Accesso non effettuato**, **L’agente continua a fallire**, **Git ha bisogno di te** | Alle Spec costruite da sole serve un agente, o Git, e solo tu puoi sistemarlo. La riga dice cosa fare e vale per tutte: fallo, clicca su **Riprova** e [riprendono](../building/1-live-or-alone.md#waits) |
| **Connessione persa · ti aspetta** | Una missione non è riuscita a raggiungere il suo provider di IA e ha smesso di provare. Aprila per riprovare |

Gli elementi sono raggruppati per progetto. Ogni riga ha un pulsante principale, come **Apri Spec**, **Apri catena**, **Apri missione**, **Riprova** o **Aumenta limite**. **Altre azioni** offre **Posticipa di 1 ora**, **Posticipa a domani**, **Fatto**, **Segna come letto** o **Segna come non letto**, e silenziare il progetto. Un elemento posticipato o fatto torna da solo se il suo stato cambia.

Ciò che ti aspetta su un altro dei tuoi computer non è in questo elenco: si vede nella sua Spec o nella sua missione. Vedi [lavorare da più computer](../cloud/2-several-computers.md).

Gli stessi elementi arrivano sul tuo telefono in [Companion](../integrations/4-mobile-companion.md) e a qualsiasi assistente collegato tramite [MCP](../integrations/5-mcp-server.md).

Con Companion chiuso, il telefono può anche avvisarti di ciò che ha bisogno di te [tramite il cloud](../cloud/4-phone-and-notices.md#notices).

## Scegliere le notifiche {#attention}

Specrails ti avvisa quando qualcosa ha bisogno di te. Come ti avvisa dipende da dove sei:

- **Fuori dall’app**: una notifica di sistema.
- **Nell’app, da un’altra parte**: un piccolo toast.
- **Lo stai già guardando**: niente.

In **Impostazioni ▸ Notifiche**, **Avvisami** attiva o disattiva tutto. In **Avvisami per**, scegli di cosa essere avvisato: domande e risposte, revisioni pronte (una consegna che ti aspetta), errori (una Spec che si è fermata o non può proseguire senza di te), limiti di spesa e lavoro finito mentre sei via.

Puoi anche aggiungere un suono, nascondere il **Badge del Dock** (quanti elementi di Da gestire non hai ancora visto) o disattivare un progetto. Gli elementi di un progetto silenziato compaiono comunque in Da gestire.
