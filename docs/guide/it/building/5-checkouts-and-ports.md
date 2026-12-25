# Checkout e porte

Una Spec viene costruita in un checkout tutto suo: un worktree Git per ogni repository che modifica, tutti sullo stesso branch, tenuti fuori dalla cartella del tuo progetto. La tua cartella e il tuo branch restano intatti, quindi più Spec possono essere costruite contemporaneamente.

## Branch

Ogni checkout parte dal branch di integrazione del repository (**Impostazioni del progetto ▸ Branch**, oppure quello di ogni repository in **Generale**). Costruire di nuovo la Spec, o rilanciarla, prosegue negli stessi checkout. Una [catena](4-chains.md) usa un solo checkout e un solo branch per tutte le sue Spec.

Specrails non lascia nessuno dei suoi file nel checkout, e solo Specrails fa commit e push da lì.

## Porte {#ports}

Due Spec costruite contemporaneamente cercherebbero entrambe la stessa porta quando avviano un server o eseguono test end-to-end. Per questo il checkout di ogni Spec riceve un proprio piccolo blocco di porte: ogni processo avviato lì riceve `PORT` (a meno che non imposti la propria) e `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` e `SPECRAILS_RUN_PORT_RANGE_END`. Fai in modo che il tuo server di sviluppo e la configurazione dei test leggano `PORT` e non si scontreranno. La vista dei [processi in background](../insights/4-background-processes.md) mostra cosa serve ciascuno.

## Quando una Spec è finita

Quando una Spec viene chiusa o scartata, i processi che la sua costruzione ha lasciato in esecuzione vengono fermati. Un giorno dopo i suoi checkout vengono tolti dal disco. Non si perde nulla:

- Ciò che nessuno ha messo in un commit viene prima messo da parte su un branch suo.
- Il branch della Spec resta.
- Ripristinare la Spec e costruirla di nuovo rimonta i checkout dove era il suo lavoro.

Un checkout che serve ancora a un’altra Spec, come quello di una catena non ancora finita, viene conservato.
