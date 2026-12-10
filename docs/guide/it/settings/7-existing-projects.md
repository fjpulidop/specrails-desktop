# Lavorare in un progetto esistente {#existing-projects}

Queste funzioni aiutano le esecuzioni a rispettare un progetto già esistente: ciò che una spec lascia fuori, le domande che l’architetto ha prima di pianificare, quali requisiti un test dimostra davvero, come descrivere il vecchio codice prima di cambiarlo e le regole che il tuo team ha già scritto. Se il tuo Specrails Core non ne supporta ancora una, il suo interruttore è spento e ti chiede di [aggiornare Core](5-updates.md).

## Fuori ambito

Ogni spec può elencare ciò che deliberatamente **non** cambia. Quick ed Explore la compilano per te; nella finestra della spec compare come **Fuori ambito** sotto la descrizione, un elemento per riga, e puoi modificarla come qualsiasi altro campo. Gli agenti la vedono con la spec a ogni lancio.

## Domande dell’architetto su Jira

In **Impostazioni del progetto ▸ Regole ▸ Ancoraggio nei progetti esistenti**, attiva **Pubblica i chiarimenti dell'architetto su Jira**. Quando un’esecuzione si ferma perché l’architetto ha bisogno di una risposta, o va avanti su delle ipotesi, Specrails le pubblica in un unico commento sul ticket Jira collegato. Rispondi a quel commento in Jira: la risposta viene aggiunta alla spec come chiarimento, e la successiva esecuzione della spec la legge. Puoi comunque rispondere a un’esecuzione in pausa dall’app.

## Requisiti dimostrati

Quando un test nomina il requisito che dimostra (`[spec:<capability>/<requirement>]` nel suo titolo), la pagina di revisione mostra **Requisiti dimostrati X/Y**: quali requisiti un test che passa dimostra, quali non ne hanno ancora uno e quali la modifica stessa ha toccato. Analisi mostra lo stesso per ogni loop. Per far fallire la CI quando un requisito modificato non ha un test, aggiungi `specrails-core pipeline trace --check --tests-passed` dopo i tuoi test.

La libreria dei loop offre anche **Controllo del drift**, un loop in sola lettura che confronta ciò che dice ogni spec con ciò che fa il codice ed elenca ogni contraddizione. Non cambia nulla.

## Baseline al contatto

Nello stesso posto, attiva **Baseline al contatto** per fare in modo che una modifica che raggiunge codice che nessuna spec descrive inizi descrivendolo: test di come il codice si comporta oggi, provati sul codice invariato, e una breve spec di ciò che esiste. La pagina di revisione mostra **Spec creata dove è passato il lavoro** con il modulo, i requisiti e i test, e il suo costo è mostrato a parte rispetto alla modifica. Se quei test falliscono sul codice invariato, l’esecuzione si ferma prima di modificare il modulo e lo dice.

## Regole del progetto {#project-rules}

**Impostazioni del progetto ▸ Regole ▸ Regole del progetto** elenca i controlli che il tuo progetto esegue già (lint, controlli dei tipi, test, CI) e ogni regola scritta in file come `CLAUDE.md` o `AGENTS.md`, divise in:

- **Applicata**: un controllo la garantisce già.
- **Automatizzabile**: un controllo potrebbe farlo. **Crea spec** la trasforma in una spec con un clic.
- **Solo umana**: qualcuno deve guardare. Compaiono in ogni pagina di revisione sotto **Serve un occhio umano**.

Le regole che Core non ha ancora potuto classificare (per esempio subito dopo aver aggiunto il progetto, quando l’inventario gira offline) sono elencate come **Non classificata**; **Riesegui l'inventario** con un provider configurato le classifica.

**Riesegui l'inventario** aggiorna l’elenco. Quando un progetto non ha ancora comandi di verifica, **Impostazioni del progetto ▸ Comandi di verifica** propone prima questi controlli.
