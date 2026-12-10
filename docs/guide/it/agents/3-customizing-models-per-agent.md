# Scegliere un modello per ruolo

Pianificare una modifica è più difficile che fare un semplice ritocco. Un profilo ti permette di dare a ogni ruolo il modello che si merita.

## Cambiare un modello

1. Apri la [pagina Agenti](1-meet-the-agents.md), poi **Profili**.
2. Seleziona un profilo.
3. Scegli un modello per ogni agente.
4. Scegli **Salva**.

La prossima esecuzione con quel profilo usa i nuovi modelli. Le esecuzioni già avviate mantengono i loro.

## Tieni due profili

Un modo semplice di lavorare è usare **Duplica** su `default` due volte e cambiare solo i modelli:

- `fast`: modelli più economici, per modifiche piccole e sicure.
- `max`: i tuoi modelli più potenti, per codice che non conosci o modifiche grandi.

I nomi usano lettere minuscole, cifre e trattini. Un profilo deve mantenere i tre ruoli; se qualcosa non va, **Salva** resta disattivato e ti dice quanti problemi correggere.

Tieni un modello potente sul revisore anche in `fast`: è l’ultimo controllo prima che il risultato arrivi a te.

## Senza profili

Puoi anche scegliere l’[IA e il modello di un rail](../pipeline/4-picking-an-engine-per-rail.md). Per i tuoi loop, imposta gli agenti e i loro modelli nel [Loop Builder](../pipeline/5-the-loop-builder.md).
