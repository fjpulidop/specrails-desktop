# Glossar {#glossary}

Du kommst von Claude Code oder Codex? Specrails behält deine Arbeitsweise bei, ein Gespräch mit einem Agenten über dein Repository, und ergänzt ein paar Begriffe drumherum. Jeder entspricht etwas, das du schon kennst.

| Specrails | In deiner CLI | Was Specrails ergänzt |
| --- | --- | --- |
| Mission | Dein Chat | Pro Projekt gespeichert, mit ihrem Verlauf und den Specs, die sie festgelegt hat |
| Intent | Was du dem Agenten sagst, bevor er anfängt | Auf einer Karte aufgeschrieben, mit dem, was stimmt, wenn es fertig ist, und vor dem Bauen mit frischem Blick gelesen |
| Spec | Der Prompt, den du einfügen würdest | Gespeichert, mit Kriterien, die vor der Lieferung jeweils einen Nachweis brauchen |
| Rail | Eine Session, die du laufen lässt | Der Agent baut eine Spec allein, innerhalb ihrer Regeln, bis sie geliefert ist |
| Kette | Mehrere Sessions nacheinander | Specs, in Reihenfolge auf einem Branch gebaut, die in einem Pull Request enden |
| Board | Deine Aufgabenliste | Jede Spec mit ihrem Zustand und die Rails, die sie bauen |
| [Cloud-Profil](../cloud/1-profiles.md) | Was du von Hand auf deinen anderen Computer kopierst | Dieselben Projekte, Specs und Missionen auf allen deinen Computern und auf deinem Telefon |

## Mission {#mission}

Eine Mission ist dein Chat: ein Gespräch mit einem Agenten, an ein Projekt gebunden, wie in Claude Code oder Codex. Du wählst den Anbieter, das Modell und den Aufwand. Der Agent liest dein Repository und antwortet in deinen Worten. Eine Mission behält ihren ganzen Verlauf, du kannst also zu ihr zurückkehren. Siehe [deine erste Mission](../missions/1-first-mission.md).

## Intent {#intent}

Ein Intent ist das, was du willst, aufgeschrieben, bevor etwas gebaut wird: was stimmt, wenn es fertig ist, wie jeder Punkt geprüft wird und was für dich entschieden wurde. Der Agent schreibt ihn, nachdem er sich dein Projekt angesehen hat; du beantwortest, was nur du entscheiden kannst, und sagst einmal Ja. Auto Check liest ihn vorher, damit ihn auch jemand bauen könnte, der das Gespräch nie gesehen hat. Mit deinem Ja wird er zu einer Spec. Siehe [vom Intent zur Spec](../missions/2-from-intent-to-spec.md).

## Spec {#spec}

Eine Spec ist ein gespeicherter Intent: was gebaut werden soll und warum, nie wie. Ihre Kriterien ändern sich nur durch eine Kriterienänderung. Während sie gebaut wird, sammelt sie Entscheidungen, Nachweise, Verifizierungen und Reviews, und ihre Lieferung endet in einem Pull Request. Siehe [Specs und das Board](../specs/1-specs-and-the-board.md).

## Rail {#rail}

Ein Rail ist eine Spec, die allein gebaut wird: derselbe Agent und dasselbe Gespräch, ohne dass jemand dabei ist. Eine Aufsicht hält den Agenten in Gang und an die Regeln der Spec: ein Limit für Zeit und Ausgaben, die Checks des Projekts und ein paar weitere. Du kannst mehrere Rails über Nacht arbeiten lassen und dir morgens ansehen, was sie geliefert haben, in der App oder auf dem Telefon. Schreib in sein Gespräch, und es geht live weiter, mit dir. Siehe [live oder allein](../building/1-live-or-alone.md).

## Kette {#chain}

Eine Kette sind mehrere gespeicherte Specs, die nacheinander auf einem Branch gebaut werden und in einem Pull Request enden. Die nächste beginnt, wenn die vorherige geliefert ist und ihre Checks bestanden sind. Siehe [Ketten](../building/4-chains.md).

## Board {#board}

Das Board zeigt deine Specs, jede mit ihrem Zustand, und die Rails, die sie bauen. Mission ist zum Reden da, das Board, um alles auf einmal zu sehen. Du wechselst oben in der Seitenleiste. Siehe [dich zurechtfinden](5-the-dashboard-tour.md).

## Was wann erscheint {#interface-level}

Eine neue Installation beginnt als Chat: eine Mission mit deinem Repository, wie in deiner CLI. Der Rest erscheint, sobald er nützlich wird:

- **Specs**: sobald es eine Spec oder eine Kette von Specs gibt.
- **Rails**: sobald eine Spec allein auf einem Rail gebaut wird.
- **Das Board**: mit einem der beiden.

Einmal geöffnet, bleibt es sichtbar. Um sofort alles zu sehen, wähle **Alles anzeigen** unten in der Seitenleiste oder **Einstellungen ▸ Darstellung ▸ Oberfläche ▸ Alles anzeigen**. Eine Installation, die schon genutzt wurde, behält die vollständige Oberfläche. MCP-Clients ändern dieselbe Einstellung mit `specrails_settings` (Abschnitt `interface`).

Die Hinweise „Du kommst von Claude Code oder Codex?“ erscheinen je einmal, wenn du einem Begriff zum ersten Mal begegnest. **Tipps wieder anzeigen** in denselben Einstellungen holt sie zurück.
