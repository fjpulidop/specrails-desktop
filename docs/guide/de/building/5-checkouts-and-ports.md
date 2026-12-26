# Arbeitskopien und Ports

Eine Spec wird in einer eigenen Arbeitskopie gebaut: ein Git-Worktree für jedes Repository, das sie ändert, alle auf demselben Branch, außerhalb deines Projektordners. Dein eigener Ordner und Branch bleiben unberührt, sodass mehrere Specs gleichzeitig gebaut werden können.

## Branches

Jede Arbeitskopie startet vom Integrations-Branch des Repositorys (**Projekteinstellungen ▸ Branch**, oder der jedes Repositorys unter **Allgemein**). Wird die Spec erneut gebaut oder neu gestartet, geht es in denselben Arbeitskopien weiter. Eine [Kette](4-chains.md) nutzt eine Arbeitskopie und einen Branch für alle ihre Specs.

In einem Repository, in dem noch niemand etwas committet hat, gibt es nichts, wovon gestartet werden kann. Die Karte sagt es, bevor du drückst, mit einem Knopf, der den ersten Commit erstellt. Liegen in seinem Ordner schon Dateien, lässt dieser Commit sie weg: Braucht der Agent sie, committe sie selbst.

Specrails hinterlässt keine eigenen Dateien in der Arbeitskopie, und nur Specrails committet und pusht von dort.

## Ports {#ports}

Zwei gleichzeitig gebaute Specs würden beide nach demselben Port greifen, wenn sie einen Server starten oder End-to-End-Tests ausführen. Deshalb bekommt die Arbeitskopie jeder Spec einen eigenen kleinen Block von Ports: Jeder dort gestartete Prozess erhält `PORT` (sofern er keinen eigenen setzt) sowie `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` und `SPECRAILS_RUN_PORT_RANGE_END`. Lass deinen Dev-Server und deine Testkonfiguration `PORT` lesen, dann kommen sie sich nicht in die Quere. Die Ansicht [Hintergrundprozesse](../insights/4-background-processes.md) zeigt, was jeder bereitstellt.

## Wenn eine Spec vorbei ist

Wenn eine Spec geschlossen oder verworfen wird, werden die Prozesse gestoppt, die ihr Bau laufen ließ. Einen Tag später werden ihre Arbeitskopien von der Festplatte entfernt. Nichts geht verloren:

- Was niemand committet hat, wird vorher auf einem eigenen Branch beiseitegelegt.
- Der Branch der Spec bleibt.
- Wird die Spec wiederhergestellt und erneut gebaut, werden die Arbeitskopien dort wieder eingebunden, wo ihre Arbeit war.

Eine Arbeitskopie, die eine andere Spec noch braucht, etwa die einer Kette, die noch nicht vorbei ist, bleibt erhalten.
