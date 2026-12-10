# Navigare, catturare e annotare

Usa il browser della missione per esaminare l’applicazione che stai costruendo e dare all’agente un contesto visivo concreto.

## Scegli la superficie giusta

L’app nativa usa WebKit su macOS e WebView2 su Windows per la navigazione nelle missioni. I flussi di sviluppo e di cattura nel browser usano una superficie basata su Playwright. Le capacità di rendering, autenticazione e cattura differiscono tra le due; una vista del browser non è automaticamente una registrazione dell’intero desktop.

Apri la pagina pertinente, scegli il viewport e attendi che si carichi. I popup di accesso appartengono a quella sessione di navigazione; completa l’autenticazione nel popup visibile e torna all’applicazione. Non incollare password o token di sessione nella missione.

## Rendi il feedback specifico

Seleziona la regione o l’elemento pertinente, poi annota la cattura nell’editor prima di allegarla alla missione. Le selezioni completate, comprese le catture a dimensione intera, passano per questa fase di revisione. Annulla per scartare la cattura; se l’allegato non riesce, mantieni aperto l’editor e riprova senza perdere le annotazioni. Spiega cosa non va, cosa dovrebbe succedere invece e come verificarlo. Per esempio: “A questa larghezza, mantieni visibile l’azione principale senza scorrimento orizzontale.”

Prima di spostare una missione in un’altra finestra, completa o annulla una cattura in corso. Il passaggio nativo può mantenere la sua sessione di navigazione; la soluzione di ripiego nel browser può richiedere prima la chiusura della superficie di cattura. Uno screenshot è una prova di ciò che era visibile, non la dimostrazione che il comportamento della pagina sia corretto.
