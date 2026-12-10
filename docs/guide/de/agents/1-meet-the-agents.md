# Die Agentenrollen verstehen {#agents}

Wenn eine Rail Implement ausführt, teilen sich spezialisierte Agenten die Arbeit. Jeder hat genau eine Aufgabe. So siehst du, wo eine Änderung geplant, gebaut und geprüft wurde.

## Wer macht was

| Rolle | Aufgabe |
| --- | --- |
| **Architekt** (`sr-architect`) | Liest die Spec und deinen Code und plant die Änderung |
| **Entwickler** (`sr-developer`) | Schreibt den Code und die Tests |
| **Prüfer** (`sr-reviewer`) | Prüft das Ergebnis gegen die Spec und kann es zurückschicken |

Der Agent, mit dem du in einer Mission sprichst, ist ein anderer. Er erkundet, legt Specs an und startet Läufe; diese drei arbeiten innerhalb eines Laufs.

Jede Rolle bekommt zuerst den [Intent](../missions/6-intent-mode.md) der Spec: warum die Änderung gewünscht ist und was sie erreichen muss.

## Die Seite „Agenten“ öffnen

Die Seite „Agenten“ gehört zu einem Projekt und hat keine eigene Schaltfläche:

1. Wechsle zu **Board** und wähle das Projekt.
2. Drücke **Cmd+4** (unter Windows und Linux **Ctrl+4**).

Sie hat drei Tabs:

- **Profile**: Lege fest, welche Modelle die Rollen verwenden. Siehe [Profile](2-profiles-and-the-balanced-default.md).
- **Nutzung**: Wie die Jobs der einzelnen Profile gelaufen sind.
- **Katalog**: Lies die drei Rollen und füge [eigene Agenten](4-custom-agents-catalog.md) hinzu.

Diese Seite brauchst du nicht, um mit Specrails zu arbeiten. Die Rollen sind in der App enthalten und brauchen keine Einrichtung.

## Das Ergebnis prüfen, nicht den Namen

Der Name einer Rolle beweist nicht, dass ihre Arbeit gut war. Öffne den [Job](../pipeline/2-the-job-detail-view.md), um jeden Schritt, die durchgeführten Prüfungen und die Befunde des Prüfers zu sehen.
