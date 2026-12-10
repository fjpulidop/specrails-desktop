# Aggiungere agenti personalizzati

Un agente personalizzato è un ruolo che scrivi tu, per esempio uno che controlla la sicurezza o le modifiche al database. Aggiungilo quando ti ritrovi a chiedere sempre lo stesso lavoro specializzato.

## Crearne uno

Apri la [pagina Agenti](1-meet-the-agents.md), poi **Catalogo**. Scegli come iniziare:

- **Modello**: una libreria di agenti già pronti per sviluppo, test, sicurezza, prodotto e altro. Scegli **Apri nello Studio →** per adattarne uno.
- **Genera**: descrivi l’agente e Claude ne prepara una bozza.
- **Vuoto**: scrivilo da zero.

Il nome deve iniziare con `custom-`. Controlla il testo e salvalo. Più avanti, **Modifica AI** ti aiuta a migliorarlo.

Anche i tre ruoli integrati sono nel catalogo, in sola lettura. Usa **Duplica** su uno di essi per partire da lì.

## Scriverne uno buono

Dagli un compito preciso. Di’ cosa deve guardare, cosa deve fare e a cosa deve rispondere. Per esempio: “Confronta una modifica dell’API con il codice che la chiama ed elenca ogni incompatibilità.”

## Usarlo

Aggiungi l’agente a un [profilo](2-profiles-and-the-balanced-default.md) e una regola di instradamento che dica quali attività gli spettano. Il lavoro senza una regola corrispondente va allo sviluppatore. Se nessuna regola punta al tuo agente, Specrails ti avvisa quando salvi.

Gli agenti personalizzati appartengono al progetto e sono conservati con i dati di Specrails, non nel tuo repository. Includili nel tuo [backup](../settings/4-where-your-data-lives.md).
