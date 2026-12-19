# Plugins hinzufügen {#plugins}

Plugins verbinden Specrails mit anderen Tools. Öffne **Plugins** in der linken Seitenleiste, um die zu sehen, die du hast, und die, die du hinzufügen kannst. Alle sind in der App enthalten.

## Der Katalog

| Plugin | Geltungsbereich | Was es tut |
| --- | --- | --- |
| **Headroom AI** | Ganz Specrails | Leitet Anfragen von Claude und Codex über einen lokalen Proxy, der Tokens spart |
| **Tapflow** | Ganz Specrails | Betreibt iPhone-Simulatoren und Android-Emulatoren, damit Agenten die mobilen Apps testen können, die sie bauen |
| **Jira** | Ein Projekt | Hält die Specs eines Projekts mit einem [Jira-Board](3-jira-integration.md) synchron |
| **Serena** | Ein Projekt | Hilft dem Agenten, sich im Code über Symbole und Verweise zurechtzufinden, nicht nur über Text |

Ein Plugin mit **Global** gilt überall. Ein Plugin mit **Projekt** wirkt nur in den Projekten, in denen du es einrichtest.

Jede Karte hat einen Knopf: **Installieren**, **Verwalten**, sobald es installiert ist, oder **Prüfen**, wenn etwas deine Aufmerksamkeit braucht.

## Headroom AI

Drücke **Installieren** auf der Karte. Öffne dann **Verwalten** und schalte es für Codex, Claude oder beide ein; vorher läuft nichts darüber. Das Panel zeigt die bei Eingabe und Ausgabe gesparten Tokens. **Alle Routen deaktivieren** schaltet es aus, und **Headroom deinstallieren** entfernt es. Hattest du Headroom schon selbst installiert, hört **Headroom trennen** auf, es zu nutzen, und lässt deine Installation in Ruhe.

## Tapflow

Tapflow überträgt den iOS-Simulator und Android-Emulatoren in Specrails. Ist es an, kann ein Agent, der eine Spec baut, die App, die er baut, und seine eigenen Tests auf einem Gerät ausführen. **Installieren** startet die Einrichtung von Tapflow, die nach deinem Passwort fragen und das Android SDK installieren kann. Dann **Tapflow einschalten**, während du testest, und danach **Tapflow ausschalten**; Geräte starten bei Bedarf. Es braucht macOS auf Apple Silicon.

## Serena

1. Drücke **Installieren** auf der Karte und wähle das Projekt. Es braucht Claude oder Codex in diesem Projekt.
2. Wähle den **KI-Anbieter** und prüfe dann **Dateien** (was sich im Projekt ändern wird) und **Voraussetzungen**. Serena braucht `uv`.
3. Drücke **Installieren**.

Agenten können es im nächsten Zug der Mission nutzen. Ist es installiert, funktioniert aber nicht, macht der Agent ohne es weiter.

Die Zeile **Status** sagt, wie es um Serena in diesem Projekt steht: *installiert*, *deaktiviert* (installiert, aber ausgeschaltet), *eingeschränkt* (installiert, aber funktioniert nicht), *verwaist* (Reste einer abgebrochenen Installation) oder *nicht installiert*. Um es auszuschalten oder zu deinstallieren, bitte den Agenten in einer Mission dieses Projekts darum.

## Jira

Drücke **Installieren** auf der Karte, wähle das Projekt und folge den Schritten. Jedes Projekt verbindet sich mit seinem eigenen Board. Siehe [Jira](3-jira-integration.md).
