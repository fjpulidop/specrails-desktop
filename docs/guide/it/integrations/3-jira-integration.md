# Tenere Jira legato al progetto

L’integrazione con Jira collega le spec di un progetto ai ticket di un progetto Jira e ne tiene sincronizzati gli stati mentre il lavoro procede. Un progetto con più repository ha comunque una sola connessione Jira.

## Configurare la mappatura

Apri **Plugin**, scegli **Installa** sulla scheda Jira (**Gestisci** se un altro progetto la usa già) e seleziona il progetto. La procedura guidata ha quattro passaggi: collega il tuo account (l’URL di Jira più l’email dell’account e un token API per Jira Cloud, oppure un token di accesso personale per Jira Data Center), scegli il progetto Jira, mappa gli stati (facoltativo; altrimenti vengono abbinati per categoria) e **Connetti**. Il token è conservato cifrato sul tuo computer.

Controlla le spec importate prima di lanciare il lavoro. Non copiare un ticket Jira solo per cambiare un altro repository: una spec può puntare a più repository. Un progetto si sincronizza con un solo progetto Jira; progetti diversi possono usarne di diversi.

## Seguire la sincronizzazione

Lanciare un rail sposta il ticket collegato in lavorazione. Un’esecuzione riuscita lo sposta nello stato di revisione, e arriva a completato solo quando la pull request della consegna viene unita o tu accetti il risultato locale; un’esecuzione fallita torna a da fare con un commento che include l’esito, l’id dell’esecuzione, il costo e la durata. Specrails interroga Jira per le modifiche fatte sulla bacheca, quindi compaiono entro l’intervallo di interrogazione e non subito. Una spec creata in un [Intent](../missions/6-intent-mode.md) arriva su Jira solo quando la sua consegna raggiunge la revisione.

Le spec che arrivano da Jira mostrano la loro chiave sulla scheda, con **Apri in Jira**. Per gestire la connessione, apri **Plugin**, scegli **Gestisci** sulla scheda Jira e seleziona il progetto. Lì trovi **Sincronizza ora**, l’interruttore **Sincronizzazione attiva**, l’elenco **Aggiornamenti Jira in sospeso** con **Riprova**, e **Disconnetti**. Disconnettere ferma la sincronizzazione e lascia le spec sulla tua bacheca.

Scartare una spec normalmente la elimina. Per spostare invece il suo ticket Jira in uno stato, sceglilo in **Allo scarto, sposta il ticket in**.

## Quando un aggiornamento fallisce

Un’esecuzione terminata non dimostra che Jira abbia accettato la modifica. Specrails riprova ogni aggiornamento, e quello che continua a fallire compare nella tua inbox invece di andare perso. Controlla che Jira consenta quel cambio di stato, poi premi **Riprova**. Se compare **Jira disconnesso**, il tuo token è scaduto: premi **Riconnetti**.
