# Glossario {#glossary}

Vieni da Claude Code o Codex? Specrails mantiene il modo in cui già lavori, una conversazione con un agente sul tuo repository, e ci aggiunge attorno qualche parola. Ognuna corrisponde a qualcosa che conosci.

| Specrails | Nella tua CLI | Cosa aggiunge Specrails |
| --- | --- | --- |
| Missione | La tua chat | Conservata per progetto, con la sua cronologia e le Spec che ha definito |
| Intent | Ciò che dici all’agente prima che cominci | Messo per iscritto su una scheda, con ciò che sarà vero quando sarà finito, e letto con occhi nuovi prima di essere costruito |
| Spec | Il prompt che incolleresti | Salvata, con criteri che richiedono ciascuno una prova prima della consegna |
| Rail | Una sessione che lasci in esecuzione | L’agente costruisce una Spec da solo, entro le sue regole, finché non è consegnata |
| Catena | Più sessioni una dopo l’altra | Spec costruite in ordine su un solo branch, che finiscono in una sola pull request |
| Board | Il tuo elenco di issue | Ogni Spec con il suo stato, e i rail che le costruiscono |
| [Profilo nel cloud](../cloud/1-profiles.md) | Ciò che copi a mano sull’altro tuo computer | Gli stessi progetti, Spec e missioni su tutti i tuoi computer, e sul telefono |

## Missione {#mission}

Una missione è la tua chat: una conversazione con un agente, legata a un progetto, come in Claude Code o Codex. Scegli il provider, il modello e lo sforzo. L’agente legge il tuo repository e risponde con parole tue. Una missione conserva tutta la sua cronologia, così puoi tornarci. Vedi [la tua prima missione](../missions/1-first-mission.md).

## Intent {#intent}

Un Intent è ciò che vuoi, messo per iscritto prima che qualsiasi cosa venga costruita: cosa sarà vero quando sarà finito, come si verifica ogni cosa e cosa è stato deciso per te. L’agente lo scrive dopo aver guardato il tuo progetto; tu rispondi a ciò che solo tu puoi decidere e dici di sì una volta sola. Auto Check lo legge prima, per assicurarsi che possa costruirlo anche chi non ha mai visto la conversazione. Con il tuo sì diventa una Spec. Vedi [dall’Intent alla Spec](../missions/2-from-intent-to-spec.md).

## Spec {#spec}

Una Spec è un Intent salvato: cosa costruire e perché, mai come. I suoi criteri cambiano solo tramite emendamento. Mentre viene costruita raccoglie decisioni, prove, verifiche e revisioni, e la sua consegna finisce in una pull request. Vedi [le Spec e il Board](../specs/1-specs-and-the-board.md).

## Rail {#rail}

Un rail è una Spec costruita da sola: lo stesso agente e la stessa conversazione, senza nessuno presente. Un supervisore fa andare avanti l’agente e lo tiene alle regole della Spec: un limite di tempo e di spesa, i controlli del progetto e poche altre. Puoi lasciare più rail al lavoro durante la notte e guardare la mattina cosa hanno consegnato, nell’app o sul telefono. Scrivi nella sua conversazione e prosegue dal vivo, con te. Vedi [dal vivo o da sola](../building/1-live-or-alone.md).

## Catena {#chain}

Una catena è un insieme di Spec salvate costruite una dopo l’altra, su un solo branch, che finiscono in una sola pull request. La successiva parte quando quella prima è stata consegnata e i suoi controlli passano. Vedi [le catene](../building/4-chains.md).

## Board {#board}

Il Board mostra le tue Spec, ognuna con il suo stato, e i rail che le costruiscono. Missione serve per parlare; il Board per vedere tutto insieme. Passa dall’uno all’altra in cima alla barra laterale. Vedi [orientarsi](5-the-dashboard-tour.md).

## Cosa compare e quando {#interface-level}

Una nuova installazione parte come una chat: una missione con il tuo repository, come nella tua CLI. Il resto compare quando diventa utile:

- **Spec**: appena esiste una Spec o una catena di Spec.
- **Rail**: appena una Spec viene costruita da sola su un rail.
- **Board**: con l’uno o l’altro.

Aprirne uno una volta lo mantiene. Per vedere subito tutto, scegli **Mostra tutto** in fondo alla barra laterale, oppure **Impostazioni ▸ Aspetto ▸ Interfaccia ▸ Mostra tutto**. Un’installazione già in uso mantiene l’interfaccia completa. I client MCP possono cambiare la stessa impostazione con `specrails_settings` (sezione `interface`).

Le note «Vieni da Claude Code o Codex?» compaiono una volta ciascuna, la prima volta che incontri un concetto. **Mostra di nuovo i suggerimenti**, nelle stesse impostazioni, le fa tornare.
