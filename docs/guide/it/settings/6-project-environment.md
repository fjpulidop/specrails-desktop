# Dare agli agenti l’ambiente che serve {#project-environment}

Alcuni progetti hanno bisogno di credenziali o di file locali per compilare e testare, per esempio un token per un registro di pacchetti privato. Una Spec viene costruita in una copia separata del tuo codice, quindi di’ a Specrails cosa passare. Non fare mai il commit di segreti per questo.

Tutto ciò che è in questa pagina si trova in **Impostazioni del progetto**.

## Indicare i nomi delle variabili

In **Ambiente ▸ Variabili d’ambiente nelle copie delle Spec**, aggiungi i **nomi** delle variabili di cui hanno bisogno gli agenti e scegli **Salva ambiente**. Specrails salva solo i nomi. Quando un agente parte, legge ogni valore dal tuo computer. Un’app aperta dal Dock o dal Finder non vede le variabili della tua shell, quindi Specrails guarda anche nella tua login shell. Tieni il valore reale nel profilo della tua shell.

| Stato | Cosa fare |
| --- | --- |
| **Ereditata** | Niente: l’app è stata avviata con essa |
| **Dalla login shell** | Niente: Specrails l’ha letta dalla tua login shell |
| **Non definita** | Aggiungi un `export` per essa al profilo della tua shell |
| **Timeout della shell**, **Lettura della shell non riuscita** | Velocizza o correggi il profilo, oppure avvia Specrails da un terminale |

Dopo aver corretto il profilo, scegli **Controlla di nuovo**. I valori non vengono mai mostrati. Su Windows, Specrails usa solo l’ambiente con cui è stato avviato.

## File .env nelle copie delle Spec

In **Ambiente ▸ File d’ambiente nelle copie delle Spec**, **Copia i file .env di questo progetto nelle copie delle Spec** copia i file `.env` ignorati di ogni repository nella copia di ogni Spec. Gli agenti lì possono leggerli; non vengono mai inclusi in un commit né mostrati in una revisione. È disattivato per impostazione predefinita.

## Scegliere cosa possono vedere gli agenti

**Ambiente ▸ Ambiente dell’agente** decide quali variabili ricevono gli agenti del progetto:

- **Eredita (predefinito)**: tutto ciò con cui Specrails è stato avviato, più i nomi che hai aggiunto.
- **Minimo**: solo l’essenziale, l’accesso del provider e i nomi che hai aggiunto. Le credenziali di cloud o database, per esempio, vengono trattenute.

Una modifica si applica agli agenti avviati dopo. Se uno strumento smette di funzionare in Minimo, aggiungi il nome della sua variabile.

## Far fare i turni al lavoro pesante {#work-slots}

Quando più agenti compilano o eseguono suite di test complete contemporaneamente, la macchina rallenta per tutti. **Ambiente ▸ Slot di esecuzione** fa fare i turni a quel lavoro. È disattivato finché non aggiungi una classe; **Aggiungi il preset heavy** aggiunge uno slot condiviso da tutti i progetti su questa macchina.

Per ogni classe, elenca i **Comandi** che la occupano sempre (per nome dell’eseguibile) e, se vuoi, le **Righe di comando** (`*` corrisponde a qualsiasi testo). Gli agenti del progetto li eseguono allora come `sr-slot run <class> -- <command>`: aspetta mentre tutti gli slot sono occupati e mostra la sua posizione in coda. Il pannello **Risorse dell'app** mostra chi occupa ogni slot e chi aspetta, e può liberare uno slot bloccato.

## Scegliere il branch

**Branch ▸ Branch di integrazione** è dove parte il branch di una Spec e dove va la sua pull request. Lascialo vuoto per usare il branch predefinito del repository. Con più repository, imposta quello di ciascuno in **Generale ▸ Repository e cartelle**.

## Guidare l’agente

- **Istruzioni dell'agente**: come l’agente deve ragionare e lavorare in questo progetto. Sostituiscono quelle generali dell’app, scritte in **Impostazioni ▸ Provider di IA ▸ Agente di missione**. Anche il `CLAUDE.md` o `AGENTS.md` del progetto viene rispettato.
- **Comandi di verifica**: i controlli che verificano una Spec. Vedi [i controlli e le regole del tuo progetto](7-existing-projects.md).
- **Sub-agenti**: se gli agenti possono avviare aiutanti che lavorano in parallelo. Ognuno usa i propri token.
- **Limiti di spesa**: i limiti giornalieri, settimanali e mensili del progetto. Vedi [limiti di spesa](../insights/1-spend-and-limits.md#daily-budget).
- **Regole ▸ Regole di un rail**: le regole con cui parte ogni nuova Spec del progetto. Vedi [regole e limiti](../building/2-rules-and-limits.md).
