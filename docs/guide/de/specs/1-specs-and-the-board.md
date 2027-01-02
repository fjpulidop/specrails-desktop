# Specs und das Board {#specs-backlog}

Eine Spec ist die Vereinbarung für eine Änderung: das Problem, das Ergebnis und die Akzeptanzkriterien. Die Specs deines Projekts bilden eine Liste, die Missionen und das Board gemeinsam nutzen.

## Woher eine Spec kommt

Jede Spec entsteht aus einem Gespräch. **Neue Spec** auf dem Board (**⌘↵**) öffnet eine neue Mission im Projekt; der Agent schreibt den [Intent](../missions/2-from-intent-to-spec.md), und dein Ja speichert ihn. Ein Intent, der auf dein Ja wartet, erscheint schon auf dem Board.

## Der Zustand einer Spec

Jede Karte zeigt den Zustand ihrer Spec:

| Zustand | Was er bedeutet |
| --- | --- |
| **Intent** | Wartet auf dein Ja |
| **Gespeichert** | Bereit zum Bauen |
| **Wird gebaut** | Ein Agent baut sie mit dir. Eine, die er allein baut, zeigt den Zustand ihres [Rails](../building/1-live-or-alone.md#rails-list), etwa **Arbeitet allein** |
| **Gestoppt** | Allein gebaut, hat sie gestoppt; die Karte sagt, welche Regel sie gestoppt hat |
| **Geliefert** | Ihr Pull Request ist offen |
| **Geschlossen** | Ihre Arbeit ist drin: Der Pull Request wurde gemergt, oder du hast sie geschlossen |
| **Verworfen** | Fallen gelassen; sie lässt sich wiederherstellen |

Eine Spec in einer [Kette](../building/4-chains.md) zeigt ihren Platz darin, etwa **2/3**. Wähle über dem Board einen Zustand, um nur diese Specs zu sehen.

Eine Karte folgt ihrer Spec. Eine Karte von Hand zu verschieben, verschiebt ihre Spec nur, wo das sinnvoll ist: zu verworfen, oder zu geschlossen, wenn sie geliefert ist. Andere Verschiebungen werden abgelehnt, weil eine Spec ihren Zustand ändert, während sie gebaut wird.

## Eine Spec öffnen

Klicke auf eine Karte, um die Spec als Dokument zu lesen: Problem, Ergebnis und Kriterien, die Entscheidungen und Kriterienänderungen, den Nachweis jedes Kriteriums, die Review-Befunde, die Regeln, die sie hatte, ihren Pull Request und einen Link zu ihrem Gespräch. Siehe [in einer Spec](2-inside-a-spec.md).

## Das Board ordnen

Suche nach Titel, Nummer oder Label, grenze die Liste mit **Filter** ein und speichere die Anordnung mit **Ansichten**.

Um mehrere Specs gleichzeitig zu bearbeiten, wähle sie mit `x`, Ctrl/Cmd-Klick oder Shift-Klick aus. Eine Leiste lässt dich sie labeln, priorisieren oder löschen.

## Zuletzt gelöscht {#recently-deleted}

Eine Spec zu löschen oder neu zu labeln passiert sofort, ohne Bestätigung. Einige Sekunden lang erscheint eine Meldung mit **Rückgängig**, und **Cmd/Ctrl+Z** tut dasselbe.

Eine gelöschte Spec oder Mission bleibt 30 Tage unter **Projekteinstellungen ▸ Zuletzt gelöscht**. Dort kannst du sie wiederherstellen oder endgültig löschen. Löschst du eine Spec, die gerade gebaut wird, stoppt ihr Bau. Ihre Kette geht ohne sie weiter, und wenn du sie wiederherstellst, ist sie dort wieder an ihrem Platz. Löschen ist nicht Verwerfen: Eine verworfene Spec bleibt mit ihrer Arbeit auf dem Board.
