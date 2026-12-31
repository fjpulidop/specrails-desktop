# Copie di lavoro e porte

Una Spec viene costruita nella propria copia di lavoro: un worktree Git per ogni repository che modifica, tutti sullo stesso branch, tenuti fuori dalla cartella del tuo progetto. La tua cartella e il tuo branch restano intatti, quindi più Spec possono essere costruite contemporaneamente.

## Branch

Ogni copia parte dal branch di integrazione del repository (**Impostazioni del progetto ▸ Branch**, oppure quello di ogni repository in **Generale**). Costruire di nuovo la Spec, o rilanciarla, prosegue nelle stesse copie. Una [catena](4-chains.md) usa una sola copia e un solo branch per tutte le sue Spec.

In un repository dove nessuno ha ancora fatto un commit non c’è da dove partire. La scheda lo dice prima che tu prema, con un pulsante che fa il primo. Se nella sua cartella ci sono già dei file, quel commit li lascia fuori: se all’agente servono, fai tu il commit con quelli.

Specrails non lascia nessuno dei suoi file nella copia, e solo Specrails fa commit e push da lì.

## Porte {#ports}

Due Spec costruite contemporaneamente cercherebbero entrambe la stessa porta quando avviano un server o eseguono test end-to-end. Per questo la copia di ogni Spec riceve un proprio piccolo blocco di porte: ogni processo avviato lì riceve `PORT` (a meno che non imposti la propria) e `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` e `SPECRAILS_RUN_PORT_RANGE_END`. Fai in modo che il tuo server di sviluppo e la configurazione dei test leggano `PORT` e non si scontreranno. La vista dei [processi in background](../insights/4-background-processes.md) mostra cosa serve ciascuno.

## Quando una Spec è finita

Quando una Spec viene chiusa o scartata, i processi che la sua costruzione ha lasciato in esecuzione vengono fermati. Un giorno dopo le sue copie vengono tolte dal disco. Non si perde nulla:

- Ciò che nessuno ha messo in un commit viene prima messo da parte su un branch suo.
- Il branch della Spec resta.
- Ripristinare la Spec e costruirla di nuovo rimonta le copie dove era il suo lavoro.

Una copia che serve ancora a un’altra Spec, come quella di una catena non ancora finita, viene conservata.
