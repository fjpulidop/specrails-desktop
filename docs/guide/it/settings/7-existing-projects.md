# I controlli e le regole del tuo progetto {#existing-projects}

Un progetto che esiste già ha i propri test, le proprie build e le proprie regole scritte. Specrails li usa per verificare ogni Spec, così il lavoro dell’agente viene tenuto allo stesso livello del tuo.

## Comandi di verifica

**Impostazioni del progetto ▸ Comandi di verifica** elenca, per repository, i controlli che verificano una Spec: test, controlli dei tipi, una build. Ogni [verifica](../building/3-verification-review-and-delivery.md) li esegue nella copia della Spec, e un fallimento causato dalla modifica blocca la consegna.

- **Rileva i controlli del progetto** li compila a partire da ciò che il progetto definisce già.
- I **Comandi di preparazione** vengono eseguiti prima di ogni verifica, in quella copia, per esempio per installare un browser di cui hanno bisogno i test. Fai in modo che si possano eseguire di nuovo senza problemi.
- Senza comandi, Specrails usa i controlli che trova nel repository, e altrimenti quelli che propone l’agente. La consegna lo dice, così puoi salvarli qui.
- I comandi scritti su [un altro dei tuoi computer](../cloud/2-several-computers.md) non vengono eseguiti su questo finché non li accetti qui.

## Regole del progetto {#project-rules}

**Impostazioni del progetto ▸ Regole ▸ Regole del progetto** elenca i controlli che il tuo progetto esegue già (lint, controlli dei tipi, test, CI) e ogni regola scritta in file come `CLAUDE.md` o `AGENTS.md`, suddivisi in:

- **Applicata**: un controllo la garantisce già.
- **Automatizzabile**: un controllo potrebbe garantirla.
- **Solo umana**: qualcuno deve guardare.

Le regole non ancora classificate (per esempio subito dopo aver aggiunto il progetto, quando l’inventario viene eseguito senza un provider) sono elencate come **Non classificata**; **Riesegui l'inventario** con un provider configurato le classifica. Quando un progetto non ha ancora comandi di verifica, **Comandi di verifica** offre per primi i controlli trovati qui.

La stessa sezione contiene **Regole di un rail**: il limite e le altre regole con cui parte ogni nuova Spec del progetto. Vedi [regole e limiti](../building/2-rules-and-limits.md).
