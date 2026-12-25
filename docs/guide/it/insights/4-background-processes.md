# Processi in background

Quando un agente avvia qualcosa che resta in esecuzione, come il server della tua app, Specrails ne tiene traccia: puoi leggerne l’output, aprire l’app e fermarla.

## Vedere cosa è in esecuzione

Fai clic su **Processi** accanto alla casella del messaggio di una missione. Elenca ciò che è in esecuzione ora e ciò che è stato eseguito prima. Fai clic su un processo per vederne i log; puoi cercarvi, mettere in pausa la vista, e copiare o scaricare ciò che è mostrato.

Se il processo serve la tua app, **Indirizzi dell’app** ha il link per questo computer e, quando l’agente l’ha esposto, quello per **La tua rete**, così puoi aprirla sul telefono.

La copia di ogni Spec ha il proprio blocco di porte, così due Spec costruite contemporaneamente possono eseguire ciascuna la propria app senza scontrarsi. Vedi [copie di lavoro e porte](../building/5-checkouts-and-ports.md#ports).

Specrails conserva la cronologia fino a 30 giorni, e non senza limite: l’output più vecchio se ne va per primo. Eliminare una missione o un progetto elimina anche la sua cronologia.

## Fermare un processo

Premi **Arresta processo**. Se non riesce, riprova. Quando una Spec viene chiusa o scartata, i processi che la sua costruzione ha lasciato in esecuzione vengono fermati.

**Disconnesso** significa che Specrails si è riavviato e non sorveglia più quel processo. Potrebbe essere ancora in esecuzione, quindi controllalo tu; Specrails non lo fermerà al posto tuo.

## Vedere cosa usa l’app

Mentre c’è lavoro in corso, la barra di stato mostra **Risorse dell'app**. Cliccaci per vedere CPU e memoria di tutto ciò che Specrails ha avviato.

## Tenere il computer attivo

Un computer in sospensione ferma gli agenti. Nell’app desktop, attiva **Mantieni il computer attivo** in **Risorse dell'app**, oppure trovalo nella palette dei comandi (**Cmd+K**, o **Ctrl+K** su Windows e Linux). Lo schermo può comunque spegnersi. Una tazza nella barra di stato indica che è attivo; cliccala per consentire di nuovo la sospensione.
