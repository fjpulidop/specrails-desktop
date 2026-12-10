# Specs und das gemeinsame Backlog {#specs-backlog}

Eine Spec ist die Vereinbarung für eine Änderung: was passieren soll, wo sie endet und wie du sie prüfst. Die Specs deines Projekts bilden ein Backlog, das Missionen und das Board gemeinsam nutzen.

## Eine nützliche Spec schreiben

Beschreibe das Problem, das erwartete Verhalten, die Abnahmekriterien und die Grenzen. Gib Beispiele und sag, was passiert, wenn etwas schiefgeht. Liste auf, was die Spec **Nicht im Umfang** hat, damit der Agent keine naheliegenden Ideen hinzufügt.

Jedes Kriterium sollte etwas sein, das du sehen oder testen kannst.

## Eine erstellen

Klicke **Neue Spec**. Das Fenster öffnet sich in **Intent**: Beschreibe das Problem, und Specrails schreibt den [Intent](../missions/6-intent-mode.md) und die Spec zum Prüfen. Die anderen Modi:

- [Quick](2-add-spec-quick-mode.md) für eine klare Anfrage.
- [Explore](3-add-spec-explore-mode.md), um sie im Gespräch zu erarbeiten.
- Raw, um die Spec selbst ohne KI zu schreiben.

## Das Board ordnen

Eine Spec ist **Entwurf**, **To-do**, **In Arbeit**, **In Prüfung**, **Fertig** oder **Abgebrochen** und hat eine Priorität von **Kritisch** bis **Niedrig**. Wähle über dem Board einen Status, um nur diese Specs zu sehen; **Aktiv** zeigt alles, was noch in Bewegung ist, und **Alle** zeigt jede.

Suche mit `/`, grenze die Liste mit **Filter** ein und speichere die Anordnung mit **Ansichten**.

Ziehe eine Karte, um sie in einen anderen Status oder auf eine andere Rail zu verschieben. Mit der Tastatur drücke `M` auf einer fokussierten Karte und wähle, wohin sie soll.

Um an mehreren Specs gleichzeitig zu arbeiten, wähle sie mit `x`, Ctrl/Cmd-Klick oder Shift-Klick aus. Eine Leiste lässt dich sie verschieben, labeln, priorisieren, auf eine Rail legen, starten oder löschen. **Auswahl starten** gibt jeder Spec ihre eigene freie Rail.

## Triage: Größe, Risiko und Loop {#triage}

Specrails schätzt jede neue oder bearbeitete Spec in **Entwurf** oder **To-do**. Das Label auf der Karte zeigt die Größe (XS bis XL), den empfohlenen Loop und wie sicher das ist. Halte die Maus darüber, um zu lesen, warum, ob die Änderung öffentliche APIs, Daten oder Sicherheit berührt und welche Dateien sie wahrscheinlich ändert. **Neu berechnen** wiederholt die Schätzung; halte die Maus über eine Karte ohne Label und klicke **Triage**.

Eine Rail ohne gewählten Loop startet mit dem empfohlenen. Du kannst immer einen anderen wählen.

## Mit Addenda iterieren

Steht schon Arbeit hinter einer Spec und du willst mehr, nutze **Addendum hinzufügen**, statt die Beschreibung umzuschreiben. Es ist eine kurze Notiz einer Art: Änderungswunsch, Review-Feedback, Klärung oder Rahmenbedingung. Offene Addenda gehen mit dem nächsten Start der Spec mit, und das Review-Paket sagt, ob jedes angewendet wurde.

## Der Verlauf der Spec {#spec-timeline}

Öffne eine Spec und wähle **Verlauf**, um ihre ganze Geschichte zu lesen: Bearbeitungen, Addenda, Missionen, Läufe, Pull Requests und Reviews, jeweils mit einem Link dorthin, wo es passiert ist. Die Kosten stehen neben dem, was sie verursacht hat; geschätzte Beträge sind mit „gesch.“ markiert.

**Übergabe exportieren** speichert diese Geschichte als Markdown oder HTML oder kopiert eine Pull-Request-Beschreibung. Alles, was wie ein Geheimnis aussieht, wird vorher ausgeblendet.

## Zuletzt gelöscht {#recently-deleted}

Eine Spec zu löschen, zu verschieben oder neu zu labeln passiert sofort, ohne Bestätigung. Einige Sekunden lang erscheint eine Meldung mit **Rückgängig**, und **Cmd/Ctrl+Z** tut dasselbe.

Eine gelöschte Spec oder Mission bleibt 30 Tage unter **Projekteinstellungen ▸ Zuletzt gelöscht**. Dort kannst du sie wiederherstellen oder endgültig löschen.

## Mehrere Repositorys

Eine Spec, die mehrere Repositorys ändert, ist trotzdem eine Spec, mit diesen ausgewählten Repositorys. Ohne Auswahl nutzt sie das primäre Repository. Siehe [ein Projekt, mehrere Repositorys](../getting-started/6-multiple-repositories.md).
