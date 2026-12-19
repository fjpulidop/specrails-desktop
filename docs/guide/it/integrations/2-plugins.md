# Aggiungere plugin {#plugins}

I plugin collegano Specrails ad altri strumenti. Apri **Plugin** nella barra laterale sinistra per vedere quelli che hai e quelli che puoi aggiungere. Sono tutti inclusi nell’app.

## Il catalogo

| Plugin | Ambito | Cosa fa |
| --- | --- | --- |
| **Headroom AI** | Tutto Specrails | Fa passare le richieste di Claude e Codex da un proxy locale che risparmia token |
| **Tapflow** | Tutto Specrails | Esegue simulatori iPhone ed emulatori Android, così gli agenti possono testare le app mobili che costruiscono |
| **Jira** | Un progetto | Mantiene le Spec di un progetto sincronizzate con un [board Jira](3-jira-integration.md) |
| **Serena** | Un progetto | Aiuta l’agente a orientarsi nel codice tramite simboli e riferimenti, non solo tramite testo |

Un plugin **Globale** si applica ovunque. Un plugin **Progetto** riguarda solo i progetti in cui lo configuri.

Ogni scheda ha un pulsante: **Installa**, **Gestisci** una volta installato, oppure **Controlla** quando qualcosa richiede la tua attenzione.

## Headroom AI

Premi **Installa** sulla scheda. Poi apri **Gestisci** e attivalo per Codex, Claude o entrambi; finché non lo fai non ci passa nulla. Il pannello mostra i token risparmiati in input e in output. **Disattiva tutte le rotte** lo spegne, e **Disinstalla Headroom** lo rimuove. Se avevi già installato Headroom per conto tuo, **Scollega Headroom** smette di usarlo e lascia stare la tua copia.

## Tapflow

Tapflow trasmette il Simulatore iOS e gli emulatori Android dentro Specrails. Con Tapflow attivo, un agente che costruisce una Spec può eseguire su un dispositivo l’app che costruisce e i propri test. **Installa** esegue la configurazione di Tapflow, che può chiederti la password e installare l’SDK di Android. Poi usa **Attiva Tapflow** mentre testi e **Disattiva Tapflow** dopo; i dispositivi si avviano quando servono. Richiede macOS su Apple Silicon.

## Serena

1. Premi **Installa** sulla scheda e scegli il progetto. Richiede Claude o Codex in quel progetto.
2. Scegli il **Provider IA**, poi controlla **File** (cosa cambierà nel progetto) e **Prerequisiti**. Serena richiede `uv`.
3. Premi **Installa**.

Gli agenti possono usarlo dal turno successivo della missione. Se è installato ma non funziona, l’agente va avanti senza.

La riga **Stato** dice com’è Serena in quel progetto: *installato*, *disattivato* (installato, ma spento), *degradato* (installato, ma non funzionante), *orfano* (residui di un’installazione interrotta) o *non installato*. Per spegnerlo o disinstallarlo, chiedilo all’agente in una missione di quel progetto.

## Jira

Premi **Installa** sulla scheda, scegli il progetto e segui i passi. Ogni progetto si collega al proprio board. Vedi [Jira](3-jira-integration.md).
