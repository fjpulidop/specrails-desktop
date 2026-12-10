# Plugins hinzufügen {#plugins}

Plugins verbinden Specrails mit anderen Tools. Öffne **Plugins** in der linken Seitenleiste, um die zu sehen, die du hast und die du hinzufügen kannst. Sie sind alle in der App enthalten.

## Der Katalog

| Plugin | Geltungsbereich | Was es tut |
| --- | --- | --- |
| **Headroom AI** | Ganz Specrails | Leitet Claude- und Codex-Anfragen über einen lokalen Proxy, der Tokens spart |
| **Tapflow** | Ganz Specrails | Betreibt iPhone-Simulatoren und Android-Emulatoren, damit du und die Agenten [mobile Apps testen](7-mobile-app-testing.md) können |
| **Jira** | Ein Projekt | Hält die Specs eines Projekts mit einem [Jira-Board](3-jira-integration.md) synchron |
| **Serena** | Ein Projekt | Hilft dem Agenten, sich im Code über Symbole und Verweise zurechtzufinden, nicht nur über Text |

Ein **Globales** Plugin gilt überall. Ein **Projekt**-Plugin wirkt nur in den Projekten, in denen du es eingerichtet hast.

Jede Karte hat eine Schaltfläche: **Installieren**, **Verwalten**, sobald es da ist, oder **Prüfen**, wenn etwas deine Aufmerksamkeit braucht.

## Headroom AI

Drücke auf der Karte **Installieren**. Öffne dann **Verwalten** und schalte es für Codex, Claude oder beide ein; solange du das nicht tust, läuft nichts darüber. Das Panel zeigt die gesparten Tokens bei Eingabe und Ausgabe. **Alle Routen deaktivieren** schaltet es aus, und **Headroom deinstallieren** entfernt es. Hattest du Headroom schon selbst installiert, hört **Headroom trennen** auf, es zu nutzen, und lässt deine Kopie in Ruhe.

## Serena

1. Drücke auf der Karte **Installieren** und wähle das Projekt. Es braucht Claude oder Codex in diesem Projekt.
2. Wähle den **KI-Anbieter** und prüfe **Dateien** (was sich im Projekt ändert) und **Voraussetzungen**. Serena braucht `uv`.
3. Drücke **Installieren**.

Agenten können es im nächsten Lauf oder Missions-Turn nutzen. Ist es installiert, funktioniert aber nicht, überspringt ein Lauf es und macht weiter.

Die Zeile **Status** sagt, wie es um Serena in diesem Projekt steht: *installiert*, *deaktiviert* (installiert, aber ausgeschaltet), *beeinträchtigt* (installiert, funktioniert aber nicht), *verwaist* (Reste einer unterbrochenen Installation) oder *nicht installiert*. Um es auszuschalten oder zu deinstallieren, bitte den Agenten in einer Mission dieses Projekts.

## Jira

Drücke auf der Karte **Installieren**, wähle das Projekt und folge den Schritten. Jedes Projekt verbindet sich mit seinem eigenen Board. Siehe [Jira](3-jira-integration.md).
