# Ein Modell pro Rolle wählen

Eine Änderung zu planen ist schwieriger als eine einfache Bearbeitung. Mit einem Profil gibst du jeder Agentenrolle das Modell, das sie verdient.

## Ein Modell ändern

1. Öffne die [Seite „Agenten“](1-meet-the-agents.md) und dann **Profile**.
2. Wähle ein Profil aus.
3. Wähle für jeden Agenten ein Modell.
4. Wähle **Speichern**.

Der nächste Lauf mit diesem Profil verwendet die neuen Modelle. Bereits gestartete Läufe behalten ihre.

## Zwei Profile behalten

Einfach arbeitest du so: **Dupliziere** `default` zweimal und ändere nur die Modelle:

- `fast`: günstigere Modelle für kleine, sichere Änderungen.
- `max`: deine stärksten Modelle für unbekannten Code oder große Änderungen.

Namen bestehen aus Kleinbuchstaben, Ziffern und Bindestrichen. Ein Profil muss die drei Rollen behalten; stimmt etwas nicht, bleibt **Speichern** deaktiviert und sagt dir, wie viele Probleme du beheben musst.

Lass auch in `fast` ein starkes Modell auf dem Prüfer: Er ist die letzte Kontrolle, bevor das Ergebnis bei dir ankommt.

## Ohne Profile

Du kannst auch [KI und Modell einer Rail](../pipeline/4-picking-an-engine-per-rail.md) wählen. Für eigene Loops legst du die Agenten und ihre Modelle im [Loop Builder](../pipeline/5-the-loop-builder.md) fest.
