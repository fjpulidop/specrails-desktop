# Tenere Jira legato al progetto

L’integrazione con Jira collega le Spec di un progetto ai ticket di un progetto Jira. Ogni ticket segue la sua Spec man mano che viene costruita. Un progetto con più repository ha comunque una sola connessione Jira.

## Configurare la corrispondenza

Apri **Plugin**, scegli **Installa** sulla scheda Jira (**Gestisci** se un altro progetto lo usa già) e seleziona il progetto. La procedura guidata ha quattro passi: collegare il tuo account (l’URL di Jira più l’email di un account e un token API per Jira Cloud, oppure un token di accesso personale per Jira Data Center), scegliere il progetto Jira, mappare gli stati (facoltativo; altrimenti vengono abbinati per categoria) e **Connetti**. Il token viene conservato cifrato sul tuo computer.

Un progetto si sincronizza con un solo progetto Jira; progetti diversi possono usarne di diversi. I ticket di Jira compaiono sul Board con la loro chiave e **Apri in Jira**.

## Il ticket segue la Spec

| La Spec | Il suo ticket Jira |
| --- | --- |
| Un Intent viene salvato come Spec | Viene creato un nuovo ticket |
| Inizia a essere costruita, dal vivo o da sola | Passa a in corso |
| Viene consegnata | Passa al tuo stato di revisione, con un commento che collega la pull request |
| Viene chiusa | Passa a fatto, con la pull request |
| Viene scartata | Passa allo stato impostato in **Allo scarto, sposta il ticket in**, oppure torna al backlog |
| Viene salvata di nuovo (ripristinata, o con la consegna ritirata) | Torna al backlog |

Un Intent ancora in definizione non viene mai inviato a Jira, e una Spec fermata resta in corso. Specrails interroga anche Jira per le modifiche fatte sul board, quindi compaiono entro l’intervallo di interrogazione e non all’istante.

Per gestire la connessione, apri **Plugin**, scegli **Gestisci** sulla scheda Jira e seleziona il progetto. Lì trovi **Sincronizza ora**, l’interruttore **Sincronizzazione attiva**, l’elenco **Aggiornamenti Jira in sospeso** con **Riprova**, e **Disconnetti**. Disconnettere ferma la sincronizzazione e lascia le Spec sul tuo board.

## Quando un aggiornamento non riesce

Specrails riprova ogni aggiornamento, e quello che continua a fallire compare in [Da gestire](../getting-started/7-the-inbox.md) come **Sincronizzazione Jira non riuscita** invece di andare perso. Controlla che Jira consenta quel cambio di stato, poi premi **Riprova**. Se gli aggiornamenti restano in **Aggiornamenti Jira in sospeso**, forse il tuo token è scaduto: premi **Disconnetti** e connetti di nuovo il progetto con un nuovo token.
