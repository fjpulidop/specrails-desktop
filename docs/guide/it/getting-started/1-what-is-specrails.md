# Cos’è Specrails

Specrails trasforma ciò che vuoi in una modifica che puoi controllare. Parli con un agente in una **missione** finché ciò che vuoi non è chiaro, lo salvi come **Spec**, e un agente la costruisce nella propria copia del tuo codice finché non viene consegnata come pull request.

## Il percorso di una modifica

1. **Parla.** Apri una missione e di’ cosa vuoi. L’agente legge il tuo progetto e chiede ciò che gli serve. Vedi [la tua prima missione](../missions/1-first-mission.md).
2. **Definisci.** L’agente mette per iscritto la tua richiesta come **Intent**: cosa sarà vero quando sarà finito e come si verifica ogni cosa. Rispondi a ciò che solo tu puoi decidere e dici di sì una volta sola: diventa una **Spec**. Vedi [dall’Intent alla Spec](../missions/2-from-intent-to-spec.md).
3. **Costruisci.** Un agente costruisce la Spec sul proprio branch, nel proprio checkout: **dal vivo**, con te nella conversazione, oppure **da sola, su un rail**, entro le regole che fissi tu. Vedi [dal vivo o da sola](../building/1-live-or-alone.md).
4. **Consegna.** L’agente dimostra ogni criterio, Specrails esegue i controlli del progetto, un altro agente revisiona la modifica e il lavoro viene consegnato come pull request in bozza. Vedi [verifica, revisione e consegna](../building/3-verification-review-and-delivery.md).
5. **Decidi.** Unisci la pull request, oppure chiudi o scarta la Spec. Ciò che ti aspetta compare in [Da gestire](7-the-inbox.md).

L’agente lavora nel proprio checkout, mai nella cartella del tuo progetto, e nulla arriva al tuo branch principale se non sei tu a unirlo.

## Cosa viene eseguito e dove

Specrails è un’unica app. Lavora tramite una CLI di programmazione che installi e a cui accedi (Claude Code, Codex, Gemini o Kimi) oppure tramite un motore locale che colleghi. Il suo motore, **Specrails Core**, è integrato: non lo installi mai e non lo aggiungi ai tuoi repository. **Impostazioni ▸ Aggiornamenti ▸ Specrails Core** mostra la versione in uso. Vedi gli [aggiornamenti](../settings/5-updates.md).

I tuoi progetti, missioni e Spec sono conservati sul tuo computer. Le chiamate ai modelli vanno al provider che scegli e possono costare denaro. Vedi [dove vivono i tuoi dati](../settings/4-where-your-data-lives.md).

Se lavori su più di un computer, un [profilo nel cloud](../cloud/1-profiles.md) tiene aggiornati su ognuno di essi i progetti che scegli, cifrati, e te li mostra sul telefono.

Continua con l’[installazione](2-installing-and-first-run.md).
