# Aggiungere plugin {#plugins}

I plugin collegano Specrails ad altri strumenti. Apri **Plugin** nella barra laterale sinistra per vedere quelli che hai e quelli che puoi aggiungere. Sono tutti inclusi nell’app.

## Il catalogo

| Plugin | Ambito | Cosa fa |
| --- | --- | --- |
| **Headroom AI** | Tutto Specrails | Fa passare le richieste di Claude e Codex da un proxy locale che risparmia token |
| **Tapflow** | Tutto Specrails | Esegue simulatori iPhone ed emulatori Android, così tu e gli agenti potete [provare le app mobili](7-mobile-app-testing.md) |
| **Jira** | Un progetto | Tiene sincronizzate le spec di un progetto con una [bacheca Jira](3-jira-integration.md) |
| **Serena** | Un progetto | Aiuta l’agente a orientarsi nel codice tramite simboli e riferimenti, non solo tramite il testo |

Un plugin **Globale** vale ovunque. Un plugin **Progetto** riguarda solo i progetti in cui lo configuri.

Ogni scheda ha un solo pulsante: **Installa**, **Gestisci** una volta installato, oppure **Controlla** quando qualcosa richiede la tua attenzione.

## Headroom AI

Premi **Installa** sulla scheda. Poi apri **Gestisci** e attivalo per Codex, Claude o entrambi; finché non lo fai, nulla passa da lì. Il pannello mostra i token risparmiati in ingresso e in uscita. **Disattiva tutte le rotte** lo spegne e **Disinstalla Headroom** lo rimuove. Se avevi già installato Headroom per conto tuo, **Scollega Headroom** smette di usarlo e lascia in pace la tua copia.

## Serena

1. Premi **Installa** sulla scheda e scegli il progetto. Richiede Claude o Codex in quel progetto.
2. Scegli il **Provider IA**, poi controlla **File** (cosa cambierà nel progetto) e **Prerequisiti**. Serena richiede `uv`.
3. Premi **Installa**.

Gli agenti possono usarlo dall’esecuzione o dal turno di missione successivo. Se è installato ma non funziona, un’esecuzione lo salta e continua.

La riga **Stato** dice come sta Serena in quel progetto: *installato*, *disattivato* (installato, ma spento), *degradato* (installato, ma non funzionante), *orfano* (resti di un’installazione interrotta) oppure *non installato*. Per spegnerlo o disinstallarlo, chiedilo all’agente in una missione di quel progetto.

## Jira

Premi **Installa** sulla scheda, scegli il progetto e segui i passaggi. Ogni progetto si collega alla propria bacheca. Vedi [Jira](3-jira-integration.md).
