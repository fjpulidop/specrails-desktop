# Dare alle esecuzioni l’ambiente che serve {#project-environment}

Alcuni progetti hanno bisogno di credenziali o file locali per compilare e testare, per esempio un token per un registry di pacchetti privato. Le esecuzioni lavorano in copie separate del tuo codice, quindi di’ a Specrails cosa passare. Non fare mai il commit di segreti per questo.

Tutto ciò che c’è in questa pagina si trova in **Impostazioni del progetto**.

## Nominare le variabili

In **Ambiente ▸ Ambiente dei worktree**, aggiungi i **nomi** delle variabili che servono alle tue esecuzioni e scegli **Salva ambiente**. Specrails salva solo i nomi. Quando un’esecuzione parte, legge ogni valore dal tuo computer. Un’app aperta dal Dock o dal Finder non vede le variabili della tua shell, quindi Specrails cerca anche nella tua login shell. Tieni il valore reale nel profilo della tua shell.

| Stato | Cosa fare |
| --- | --- |
| **Ereditata** | Niente: l’app è stata avviata con essa |
| **Dalla login shell** | Niente: Specrails l’ha letta dalla tua login shell |
| **Non definita** | Aggiungi un `export` per essa al profilo della tua shell |
| **Timeout della shell**, **Lettura della shell non riuscita** | Velocizza o correggi il profilo, oppure avvia Specrails da un terminale |

Dopo aver corretto il profilo, scegli **Controlla di nuovo**. Un’esecuzione con un nome mancante parte comunque, e il suo log dice quale. I valori non vengono mai mostrati. Su Windows, Specrails usa solo l’ambiente con cui è stato avviato.

## Copiare i file .env nelle esecuzioni

In **Ambiente ▸ File di ambiente nelle esecuzioni**, **Copia i file .env di questo progetto nelle esecuzioni** copia in ogni esecuzione i file `.env` ignorati di ogni repository. Gli agenti in quelle esecuzioni possono leggerli; non vengono mai committati né mostrati nelle revisioni. È disattivato per impostazione predefinita.

## Scegliere cosa possono vedere gli agenti

**Ambiente ▸ Ambiente degli agenti** decide quali variabili ricevono gli agenti del progetto:

- **Eredita (predefinito)**: tutto ciò con cui è stato avviato Specrails, più i nomi che hai aggiunto.
- **Minimo**: solo le basi, l’accesso del provider e i nomi che hai aggiunto. Per esempio, le credenziali cloud o del database vengono trattenute.

Una modifica si applica agli agenti avviati dopo. Se uno strumento smette di funzionare in Minimo, aggiungi il nome della sua variabile.

## Far alternare il lavoro pesante {#work-slots}

Quando più agenti compilano o avviano suite di test complete insieme, la macchina rallenta per tutti. **Ambiente ▸ Slot di esecuzione** fa alternare quel lavoro. È disattivato finché non aggiungi una classe; **Aggiungi il preset heavy** aggiunge uno slot condiviso da tutti i progetti di questa macchina.

Per ogni classe, indica i **comandi** che la usano sempre (per nome dell'eseguibile) e, se vuoi, delle **righe di comando** (`*` corrisponde a qualsiasi testo). Agenti, rail e loop del progetto li avviano allora con `sr-slot run <classe> -- <comando>`: attende finché tutti gli slot sono occupati e mostra il suo posto in coda. Il pannello **Risorse dell'app** mostra chi occupa ogni slot e chi attende, e può liberare uno slot bloccato. Serve un Core che supporti gli slot; fino ad allora non cambia nulla.

## Proprietà Gradle per Android

Se provi un’app Android su un dispositivo, **Ambiente ▸ Proprietà Gradle per Test in Mobile Device** passa un file di proprietà alla compilazione:

- **Automatico (predefinito)** usa `properties/<flavor>.properties` quando il progetto ne ha uno.
- **Un file** usa sempre il file che scegli.
- **Nessuno** non passa nulla.

## Scegliere il branch

**Branch ▸ Branch di integrazione** è da dove partono i rail e dove vanno le loro pull request. Lascialo vuoto per usare il branch predefinito del repository. Con più repository, impostalo per ciascuno in **Generale ▸ Repository e cartelle**.

## Impostare i controlli

**Comandi di verifica** elenca i comandi che devono passare dopo che l’agente ha finito, come i tuoi test; ciò che fallisce torna all’agente. **Rileva i controlli del progetto** li compila. Con un elenco vuoto, l’architetto propone dei controlli a ogni esecuzione. Vedi anche le [regole del progetto](7-existing-projects.md).

## Guidare l’agente

- **Istruzioni dell'agente**: come l’agente deve ragionare e lavorare in questo progetto. Sostituiscono quelle globali, scritte in **Impostazioni ▸ Provider di IA ▸ Agente di missione**.
- **Generale ▸ Pre-prompt dei rail**: istruzioni aggiuntive solo per le esecuzioni Implement.
- **Sotto-agenti**: se le missioni possono avviare aiutanti che lavorano in parallelo. Ognuno usa i propri token.
- **Budget ▸ Limite di revisione**: quante consegne possono aspettare la tua revisione prima che le nuove esecuzioni vengano rifiutate.
