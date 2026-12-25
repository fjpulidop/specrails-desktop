# Regole e limiti

Una Spec costruita da sola è la Spec più le sue regole, e nient’altro. Tutto il resto l’agente lo stabilisce da solo; se andare avanti significasse infrangere una regola, si ferma e dice quale. Solo tu cambi le regole: l’agente che costruisce la Spec non può.

## Le regole di un rail

| Regola | Cosa significa | Per impostazione predefinita |
| --- | --- | --- |
| **Limite** | Il tempo massimo per cui l’agente può lavorare e il massimo che può spendere su questa Spec. Il tempo in attesa di un limite di utilizzo o della rete non conta | Quattro ore di lavoro, nessun limite di spesa |
| **La macchina** | Niente sudo, niente configurazione di sistema, niente download alla cieca, niente credenziali. Installa strumenti solo per l’utente corrente | Rigorosa |
| **Non abbassare l’asticella** | Non passa mai eliminando o disattivando test o abbassando una soglia. Un test sbagliato viene corretto, e lo dice | Attiva |
| **Ciò che ha solo una persona** | Chiavi, account, pagamenti, permessi di altri. Si ferma e dice cosa le serve | Si ferma |
| **Nessun progresso** | Lo stesso errore più e più volte: prima un avviso per cambiare approccio, poi si ferma | Un avviso alla terza ripetizione, uno stop alla sesta |
| **Errore di Specrails** | Quando è Specrails stesso a fallire, riprova e poi si ferma. Non lo aggira mai | Un nuovo tentativo |

Le stesse regole valgono dal vivo, tranne che dal vivo non c’è nessun limite di tempo né di spesa a meno che tu non ne fissi uno.

## Cambiarle per una Spec

Ogni regola si può cambiare per una sola Spec: prima che vada su un rail (**Limiti…** sull’Intent, **Lascia che si costruisca da sola…** su una Spec salvata), con **Rilancia con più margine…** oppure con **Cambia le sue regole**. Alcuni esempi:

- **Limite**: di più, di meno, o nessuno.
- **La macchina**: **Consentito solo per questa Spec**, una riga per ogni installazione o accesso che le serve. Consenti qualcosa di specifico invece di allentare l’intera regola: è il tuo computer e nessuno sta guardando.
- **Non abbassare l’asticella**: disattivata, per una Spec che rimuove una funzionalità e i suoi test.
- **Ciò che ha solo una persona**: **Fornito in anticipo**, una riga per ogni cosa di cui avrà bisogno e dove trovarla.
- **Nessun progresso**: cambia **Avvisa a** e **Ferma a**, oppure disattivala.
- **Errore di Specrails**: più **Nuovi tentativi**.

Ogni modifica viene scritta nella Spec, segnata come **modificata per questa Spec**, e compare nella sua pull request.

## I valori predefiniti del progetto

Ogni nuova Spec parte con le regole del progetto. Cambiale in **Impostazioni del progetto ▸ Regole ▸ Regole di un rail**, oppure spunta **Usa queste regole anche per le prossime Spec di questo progetto** quando ne lanci una. **Torna a quelle di Specrails** ripristina i valori predefiniti.

## Limiti di spesa

Il limite della Spec vale solo per quella Spec. I [limiti di spesa](../insights/1-spend-and-limits.md#daily-budget) giornalieri, settimanali e mensili, per il progetto e per l’intera app, valgono al di sopra. Mentre uno è esaurito:

- I rail aspettano (**In attesa che un limite di spesa venga ripristinato o aumentato**) e ripartono da soli quando si azzera o lo aumenti.
- Lanciare una Spec da sola viene rifiutato.
- Costruire dal vivo continua: ci sei tu.

## Le protezioni che non cambiano mai

Alcune cose non sono regole ma il modo in cui Specrails è fatto, dal vivo o da sola: mentre definisce, l’agente non può modificare nulla; costruisce solo nel proprio checkout; non può salvare una Spec, cambiarne le regole, segnare un criterio come soddisfatto senza una prova che passa, né approvare la propria revisione; e solo Specrails fa i commit, il push e apre la pull request. Vedi anche la [policy di sicurezza degli agenti](6-agent-safety-policy.md).
