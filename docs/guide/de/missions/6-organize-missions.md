# Mit mehreren Missionen arbeiten

Mit dem Agenten zu sprechen ist der wichtigste Weg, mit Specrails zu arbeiten. Diese Seite zeigt, wo der Chat ist, wie du mehrere Missionen nebeneinander hältst und was eine Mission verbraucht.

## Wo der Chat ist

- **In Mission** (wo du anfängst) ist die Mission der Chat. Er füllt das Fenster, und die linke Seitenleiste listet deine Projekte und Missionen.
- **Im Board** wartet der Agent in einer schwebenden Blase. Klicke darauf oder drücke **Cmd+Shift+A** (**Ctrl+Shift+A** unter Windows und Linux), um zu sprechen, während du das Board ansiehst.
- **Auf einem anderen deiner Computer** kannst du bei einem Projekt in einem Cloud-Profil die Missionen lesen, die auf diesem sind, und [dort mit ihnen weitermachen](../cloud/2-several-computers.md#continue-here). Immer nur ein Computer schreibt in einer Mission.

## Sehen, was eine Mission verbraucht

**Verbrauch** neben dem Nachrichtenfeld zeigt die Tokens und Kosten der Mission, nach Agent: der Hauptagent und seine Sub-Agenten. Er warnt dich, wenn das Gespräch den Großteil des Fensters des Agenten füllt. Ist es fast voll, beginnt `/compact` (oder **Neu beginnen mit Zusammenfassung**) eine neue Sitzung, die nur eine Zusammenfassung der Mission kennt. Dein Verlauf bleibt erhalten.

## In mehreren Missionen nebeneinander arbeiten

- **Eine neben die andere öffnen.** Ziehe eine Mission aus der Seitenleiste auf die, in der du bist. Oder klicke mit der rechten Maustaste darauf und wähle **Geteilte Ansicht**, **Rechts öffnen** oder **Unten öffnen**.
- **Daneben eine neue starten.** Nutze den Pfeil neben **Neue Mission**: **Rechts öffnen**, **Unten öffnen** oder **In neuem Fenster öffnen**.
- **Anordnen.** **Bereiche teilen und anordnen** oben in jeder Mission verschiebt, tauscht, maximiert oder schließt einen Bereich. Ziehe die Linie zwischen zwei Bereichen, um ihre Größe zu ändern. Einen Bereich zu schließen stoppt die Mission nie.

## Deine Missionen in Ordnung halten

- **Umbenennen:** Doppelklicke auf den Namen in der Seitenleiste.
- **Filtern:** Das Symbol neben **Projekte** zeigt **Alle**, **Aktiv** (arbeiten gerade) oder **Archiviert**.
- **Favoriten:** **Zu Favoriten hinzufügen** hält eine Mission oben. Dein Telefon zeigt [dieselben Favoriten](../integrations/4-mobile-companion.md).
- **Archivieren** hält eine fertige Mission schreibgeschützt, bis du sie mit **Wiederherstellen** zurückholst. Gelöschte Missionen eines Projekts bleiben dort 30 Tage unter **Zuletzt gelöscht**.

Markiere Text in einer Mission, um ihn weiterzuverwenden: **Dazu fragen** (eine Zwischenfrage, die nicht gespeichert wird), **Zur Mission hinzufügen** oder **Separate Mission starten**.

## Sub-Agenten {#sub-agents}

Manche Anbieter teilen eine Aufgabe auf Sub-Agenten auf, die parallel arbeiten. Sie sind standardmäßig an, und jeder erhöht die Kosten. Schalte sie unter **Projekteinstellungen ▸ Sub-Agenten** aus oder wähle dort unter **Sub-Agenten ausführen mit** einen anderen Anbieter und ein anderes Modell für sie.

## Konnektoren

Missionen können die Konnektoren und MCP-Server nutzen, die du in Claude oder Codex eingerichtet hast. Sie sind anfangs an, und manche fügen jeder Anfrage Tausende Tokens hinzu. **Einstellungen ▸ KI-Anbieter ▸ Konnektoren in Missionen** listet sie auf: Schalte die aus, die du nicht brauchst. **Größen messen** schätzt, wie viel jeder hinzufügt.
