# Glossario {#glossary}

Arrivi da Claude Code o Codex? Specrails mantiene il tuo modo di lavorare, una conversazione con un agente sul tuo repository, e aggiunge qualche parola intorno. Ognuna corrisponde a qualcosa che conosci già.

| Specrails | Nella tua CLI | Cosa aggiunge Specrails |
| --- | --- | --- |
| Mission | La tua chat | Salvata per progetto, con la cronologia, le ricevute e il lavoro che ha avviato |
| Intent | Una sessione sul suo branch | Un worktree tutto suo e, quando lo affidi, una verifica e una pull request |
| Spec | Il prompt che incolleresti | Scritta, con criteri di accettazione che vengono verificati |
| Rail | Uno script che conduce una sessione per te | Costruisce e consegna una spec, in parallelo ad altri rail |
| Loop | I passaggi di quello script | Ricette riutilizzabili: pianificare, costruire, verificare, rivedere |
| Board | La tua lista di attività | Spec e rail affiancati, con il lavoro in corso |

## Mission {#mission}

Una mission è la tua chat: una conversazione con un agente, legata a un progetto, come in Claude Code o Codex. L'agente legge il tuo repository e risponde con le tue parole. Una mission conserva tutta la cronologia, quindi puoi tornarci quando vuoi, e mostra nello stesso posto il lavoro che ha avviato (esecuzioni, consegne, processi).

## Intent {#intent}

Un Intent è una sessione di Claude Code o Codex nel suo worktree, che Specrails può verificare e consegnare. Costruite la modifica insieme nella chat mentre il tuo branch resta intatto. Quando ti convince, **Affida** trasforma ciò che è stato costruito in una spec, lo verifica e prepara una pull request.

Prima di qualsiasi spec, l'agente concorda con te un *intent*: una scheda breve con il problema, il risultato e come capirai che ha funzionato. Da quella scheda scegli **Esplora** (una sessione Intent) o **Delega** (l'agente scrive la spec e un rail la costruisce). Vedi [la modalità Intent](../missions/6-intent-mode.md).

## Spec {#spec}

Una spec è l'incarico scritto di una modifica: un titolo, cosa e perché, e criteri di accettazione. Pensa al prompt che incolleresti in una sessione, salvato, versionato e verificabile. I rail costruiscono le spec e verificano il risultato con i loro criteri. Vedi [spec e backlog](../specs/1-specs-and-the-backlog.md).

## Rail {#rail}

Un rail è una pipeline riutilizzabile che costruisce e consegna una spec. Esegue un loop in un worktree isolato e termina con una pull request o un merge locale che decidi tu. Più rail procedono in parallelo, ognuno sulla propria copia del repository: puoi lasciare il lavoro in corso durante la notte e rivederlo al mattino, dall'app o dal telefono. Vedi [rail e job](../pipeline/1-rails-and-jobs.md).

## Loop {#loop}

Un loop è la ricetta che un rail segue, passo dopo passo: per esempio pianificare, costruire, verificare e rivedere. È ciò che altrimenti scriveresti in una sessione, un prompt alla volta. Usa i loop inclusi o crea i tuoi in **Loop**. Vedi [il Loop Builder](../pipeline/5-the-loop-builder.md).

## Board {#board}

Il Board mostra spec e rail affiancati, come una lista di attività che fa anche il lavoro. Mission serve per parlare; il Board, per vedere tutto in una volta. Passa dall'uno all'altro in cima alla barra laterale. Vedi [Mission e Board](5-the-dashboard-tour.md).

## Cosa appare, e quando {#interface-level}

Una nuova installazione inizia come una chat: una mission con il tuo repository, come nella tua CLI. Il resto appare quando diventa utile:

- **Spec e Board**: appena esiste una spec (la scrive l'agente, o il tuo repository ne ha già).
- **Rail e job**: appena una spec è su un rail o qualcosa è stato eseguito.
- **Intent**: la prima volta che l'agente te ne propone uno, di solito quando chiedi una modifica da costruire isolata o in parallelo.
- **Loop**: appena crei un loop o un loop è stato eseguito.

Aprirli una volta li lascia visibili. Per vedere tutto subito, scegli **Mostra tutto** in fondo alla barra laterale, oppure **Impostazioni ▸ Aspetto ▸ Interfaccia ▸ Mostra tutto**. Un'installazione già in uso mantiene l'interfaccia completa. I client MCP possono cambiare la stessa impostazione con `specrails_settings` (sezione `interface`).

Le note «Arrivi da Claude Code o Codex?» compaiono una volta ciascuna, la prima volta che incontri un concetto. **Mostra di nuovo i suggerimenti**, nelle stesse impostazioni, le fa tornare.
