# Eine Spec mit Quick oder Raw erstellen

Quick macht aus einer klaren Anfrage eine Spec, die du prüfen kannst. Raw speichert genau das, was du schreibst, ohne KI. Kennst du das Problem, aber nicht die Lösung, nutze [Intent](../missions/6-intent-mode.md), den Modus, in dem **Neue Spec** sich öffnet.

## Quick: die KI schreibt es

1. Klicke **Neue Spec** und wähle **Quick**.
2. Sag, wer die Änderung braucht, was passieren soll und wie du es prüfst. Hänge Mockups oder Dokumente an oder nutze **Von einer Website**, um einen Teil einer Webseite zu erfassen.
3. Wähle in einem Projekt mit mehreren Repositorys, welche sie ändert.
4. Drücke **Spec generieren**. Eine Meldung zeigt die Zeit; **Ansehen** öffnet die Spec, wenn sie fertig ist.

Die Zeile **Kontext:** zeigt, wie viel von deinem Projekt die KI liest, bevor sie schreibt. Öffne sie, um den [Kontext-Regler](3-add-spec-explore-mode.md#context-scope) zu bewegen: Mehr Kontext dauert länger und kostet mehr, aber die Spec passt besser zu deinem Code.

Darin hat die **Feinabstimmung** die Option **Mit Contract Layer anreichern**, die die genauen Namen, Daten und Dateien hinzufügt, die die Änderung nutzen soll. Siehe [den Contract Layer](4-drafts-and-contract-layer.md).

Lies das Ergebnis, bevor du es startest. Korrigiere alles, was die KI angenommen hat.

## Raw: selbst schreiben

Wähle **Raw**, schreibe oder füge die Spec ein, lege Titel, Priorität und Labels fest und drücke **Erstellen**. Es läuft keine KI. Einen Intent kannst du später von der Spec aus hinzufügen.

## Speichern startet nichts

Die Spec kommt ins Backlog. Um sie zu bauen, lege sie auf [eine Rail](../pipeline/1-rails-and-jobs.md). Sind noch Entscheidungen offen, mach in [Explore](3-add-spec-explore-mode.md) weiter.
