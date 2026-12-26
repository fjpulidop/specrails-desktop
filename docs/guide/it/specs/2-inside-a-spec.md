# Dentro una Spec

Una Spec salvata conserva ciò che è stato concordato e, man mano che viene costruita, tutto ciò che le è successo. Nulla di precedente viene riscritto: si aggiungono fatti nuovi.

## Cosa contiene

- **Ciò che è stato concordato**: titolo, risultato, criteri e come si verifica ciascuno, le tue risposte, ciò che si è deciso nel definirla, problema, vincoli, ciò che è fuori ambito e, con più repository, dove viene costruita. Se hai detto di sì nella conversazione, anche le tue parole. Vedi [dall’Intent alla Spec](../missions/2-from-intent-to-spec.md).
- **Decisioni**: ciò che l’agente ha stabilito e che la Spec non diceva, ognuna con il suo motivo (`D1`, `D2`…). Quando una prende il posto di una precedente, quella precedente resta barrata, insieme a quella che l’ha sostituita.
- **Emendamenti**: un criterio aggiunto, modificato o ritirato, con il suo motivo. Ciò che chiedi tu entra subito, con le tue parole. Ciò che l’agente propone dal vivo aspetta che tu lo accetti o lo rifiuti; da solo, applica l’emendamento e lo registra.
- **Prove**: come viene dimostrato ogni criterio, un test o una prova, oppure una nota perché tu lo giudichi.
- **Verifiche e revisioni**: l’ultima esecuzione dei controlli del progetto e ogni rilievo della revisione.
- **Le regole** con cui viene costruita, e quanto ha lavorato e speso.
- **La consegna**: la sua pull request, oppure il branch locale.

## Il pannello della Spec

Nella conversazione che la costruisce, la riga sopra la casella del messaggio apre il **pannello della Spec**: la stessa immagine che vede l’agente.

- Ogni criterio e a che punto è: **Senza prova**, **Con prova**, **Verificato sul contenuto attuale**, **A tuo giudizio**, oppure **Ritirato** da un emendamento.
- **Cosa manca per consegnare**: criteri senza prova, emendamenti che aspettano te, rilievi che bloccano, contenuto non verificato o non revisionato.
- **Ultima verifica**, **Revisione**, **Decisioni ed emendamenti**, **Regole e limite** e **Cosa ha fatto il supervisore**.
- **Tocca a te**, in cima: una riga per ogni cosa che devi decidere.

## Cosa puoi farci

**Altre azioni** nel pannello o nel suo documento:

| Azione | Cosa fa |
| --- | --- |
| **Apri la sua conversazione** | Va alla missione che la costruisce |
| **Cambia le sue regole** | Il limite e le altre [regole](../building/2-rules-and-limits.md) per questa Spec |
| **Aggiungi a una catena…** | La costruisce dopo altre, sullo stesso branch. Vedi [le catene](../building/4-chains.md) |
| **Chiudila** | Il suo lavoro è integrato: non le succederà più nulla |
| **Ritira la consegna** | Chiude la sua pull request. Il lavoro resta e la Spec aspetta, ferma |
| **Scarta** | Mette da parte la Spec. Il suo lavoro resta dov’è e si può ripristinare |
| **Ripristina** | Riporta indietro una Spec scartata |

Una Spec consegnata offre **Unisci** quando GitHub accetta la sua pull request, e si chiude appena viene unita; quando qualcosa la trattiene, si può chiedere al suo agente di sistemarlo. Vedi [l’unione](../building/3-verification-review-and-delivery.md#merging).

Un giorno dopo che una Spec è stata chiusa o scartata, la sua copia di lavoro viene tolta dal disco; tutto ciò che non è in un commit viene prima messo da parte su un branch. Ripristinare la Spec e costruirla di nuovo la rimonta. Vedi [copie di lavoro e porte](../building/5-checkouts-and-ports.md).

## La sua cronologia

Alla fine del pannello, **Cronologia** mostra che cosa è cambiato nella Spec, dal più recente: chi l’ha fatto, da dove, su quale dei tuoi computer e che cosa. Comincia dalla prima modifica fatta con questa versione di Specrails.

**Vedi questa versione** mostra ciò che la Spec diceva allora accanto a ciò che dice adesso. **Ripristina questa versione** fa una nuova modifica, tua, e non si perde nulla: un Intent torna per intero; una Spec salvata solo nei suoi criteri, e non mentre è in costruzione. Com’è andato il lavoro (stato, prove, revisioni, regole, consegna) non torna mai. **Crea un nuovo Intent** ne comincia un altro da quella versione; è ciò che offre una Spec chiusa o scartata.

Se è stato incollato qualcosa per errore, **Dimentica questa versione** cancella ciò che diceva, e **Cancella la cronologia** cancella tutto. Un emendamento conserva il testo che ha sostituito, e quello fa parte della Spec, non della sua cronologia.

In un [profilo nel cloud](../cloud/2-several-computers.md), una copia che un altro computer ha già scaricato e non aggiorna mai resta fuori portata: se c’era una password, cambiala.

## Dove viene conservata

Ogni Spec è una cartella sotto `~/.specrails/projects/<project>/specs/`, con il suo Markdown e le sue prove. Non sta nel tuo repository. Vedi [dove vivono i tuoi dati](../settings/4-where-your-data-lives.md).
