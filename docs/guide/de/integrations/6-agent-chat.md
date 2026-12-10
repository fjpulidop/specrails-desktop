# Mit dem Agenten sprechen

Mit dem Agenten zu sprechen ist der wichtigste Weg, mit Specrails zu arbeiten. Jedes Gespräch ist eine **Mission**: Du sagst, was du willst, und der Agent liest dein Projekt, schreibt Specs, startet Arbeit und bringt dir die Entscheidungen.

## Wo der Chat ist

- **In Mission** (wo du anfängst) ist die Mission der Chat. Er füllt das Fenster, und die linke Seitenleiste listet deine Projekte und Missionen.
- **Im Board** wartet der Agent in einer schwebenden Blase. Klicke darauf oder drücke **Cmd+Shift+A** (**Ctrl+Shift+A** unter Windows und Linux), um zu sprechen, während du das Board ansiehst.

## Etwas anfragen

Beschreibe das Ergebnis, das du willst, und die Grenzen. Tippe `@`, um eine Datei, eine Rail oder anderen Kontext hinzuzufügen, und `#`, um eine Spec hinzuzufügen. Spec-Nummern und Lauf-IDs in den Antworten sind Links.

Um eine Änderung gemeinsam mit dem Agenten zu bauen, beginne beim Problem: siehe [Intent](../missions/6-intent-mode.md).

Ist der Agent beschäftigt, wartet deine Nachricht, bis sie dran ist. Du kannst sie bearbeiten, löschen oder mit **Steuern** zustellen, ohne den Agenten zu stoppen. Siehe [Steuern](../missions/2-steering-and-receipts.md).

## Wählen, was der Agent darf

Die Stufe neben dem Nachrichtenfeld setzt die Grenze. Drücke **Shift+Tab**, um sie zu ändern. Jede Stufe enthält die vorherigen:

| Stufe | Was sie kann |
| --- | --- |
| **Beobachten** | Nur lesen; nichts ändert sich |
| **Bearbeiten** | Specs und Einstellungen anlegen und bearbeiten |
| **Ausführen** | KI-Arbeit starten, die Geld kostet |
| **Autonom** | Dinge löschen und stoppen |

Missionen starten in **Autonom**, bis du eine andere Stufe wählst; danach merkt sich Specrails deine Wahl. Das Hochstufen auf **Autonom** verlangt eine Bestätigung. Braucht eine Aktion eine höhere Stufe, hält der Agent an und sagt dir, welche.

## Der Arbeit folgen

**Plan** zeigt die Aufgabenliste des Agenten, während er vorankommt. Startet er einen Lauf, zeigt eine Leiste über dem Nachrichtenfeld, was der Lauf gerade tut, die Zeit und die bisherigen Kosten, und bietet an, was er von dir braucht. Klicke auf die Leiste, um den ganzen Lauf zu sehen.

## Sehen, wie voll der Kontext ist

Der kleine Ring neben dem Nachrichtenfeld zeigt, wie viel von der Mission die KI noch im Blick hat. Klicke darauf für die Zahlen. Ist er fast voll, beginnt **Neu beginnen mit Zusammenfassung** eine neue Sitzung, die nur eine Zusammenfassung der Mission kennt. Dein Verlauf bleibt erhalten.

## In mehreren Missionen nebeneinander arbeiten

- **Eine neben die andere öffnen.** Ziehe eine Mission aus der Seitenleiste auf die, in der du bist. Oder klicke mit der rechten Maustaste darauf und wähle **Geteilte Ansicht**, **Rechts öffnen** oder **Unten öffnen**.
- **Daneben eine neue starten.** Nutze den Pfeil neben **Neue Mission**: **Rechts öffnen**, **Unten öffnen** oder **In neuem Fenster öffnen**.
- **Anordnen.** **Bereiche teilen und anordnen** oben in jeder Mission verschiebt, tauscht, maximiert oder schließt einen Bereich. Ziehe die Linie zwischen zwei Bereichen, um ihre Größe zu ändern. Einen Bereich zu schließen stoppt die Mission nie.

## Deine Missionen in Ordnung halten

- **Umbenennen:** Doppelklicke auf den Namen in der Seitenleiste.
- **Filtern:** Das Symbol neben **Projekte** wechselt zwischen **Alle**, **Aktiv** (arbeiten gerade) und **Archiviert**.
- **Favoriten:** **Zu Favoriten hinzufügen** hält eine Mission oben. Dein Smartphone zeigt [dieselben Favoriten](4-mobile-companion.md).
- **Archivieren** hält eine fertige Mission schreibgeschützt, bis du sie mit **Wiederherstellen** zurückholst. Gelöschte Missionen bleiben 30 Tage unter **Zuletzt gelöscht**.

Markiere Text in einer Mission, um ihn weiterzuverwenden: **Dazu fragen** (eine Zwischenfrage, die nicht gespeichert wird), **Zur Mission hinzufügen** oder **Separate Mission starten**.

## Sub-Agenten

Manche Anbieter teilen eine Aufgabe auf Sub-Agenten auf, die parallel arbeiten. Sie sind standardmäßig an, und jeder erhöht die Kosten. Schalte sie unter **Projekteinstellungen ▸ Sub-Agenten** aus oder wähle dort unter **Sub-Agenten ausführen mit** einen anderen Anbieter und ein anderes Modell für sie.

## Konnektoren

Missionen können die Konnektoren und MCP-Server nutzen, die du in Claude oder Codex eingerichtet hast. Sie sind anfangs an, und manche fügen jeder Anfrage Tausende Tokens hinzu. **Einstellungen ▸ KI-Anbieter ▸ Konnektoren in Missionen** listet sie auf: Schalte die aus, die du nicht brauchst. **Größen messen** schätzt, wie viel jeder hinzufügt.
