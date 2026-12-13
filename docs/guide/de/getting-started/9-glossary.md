# Glossar {#glossary}

Du kommst von Claude Code oder Codex? Specrails behält deine Arbeitsweise bei, ein Gespräch mit einem Agenten über dein Repository, und ergänzt ein paar Begriffe drumherum. Jeder entspricht etwas, das du schon kennst.

| Specrails | In deiner CLI | Was Specrails ergänzt |
| --- | --- | --- |
| Mission | Dein Chat | Pro Projekt gespeichert, mit Verlauf, Belegen und der Arbeit, die sie gestartet hat |
| Intent | Eine Session auf eigenem Branch | Ein eigener Worktree, dann eine Prüfung und ein Pull Request, wenn du übergibst |
| Spec | Der Prompt, den du einfügen würdest | Schriftlich, mit Akzeptanzkriterien, die geprüft werden |
| Rail | Ein Skript, das eine Session für dich führt | Baut und liefert eine Spec, parallel zu anderen Rails |
| Loop | Die Schritte dieses Skripts | Wiederverwendbare Rezepte: planen, bauen, prüfen, reviewen |
| Board | Deine Aufgabenliste | Specs und Rails nebeneinander, mit der Arbeit, die darauf läuft |

## Mission {#mission}

Eine Mission ist dein Chat: ein Gespräch mit einem Agenten, an ein Projekt gebunden, wie in Claude Code oder Codex. Der Agent liest dein Repository und antwortet in deinen Worten. Eine Mission behält ihren ganzen Verlauf, du kannst also jederzeit zurückkehren, und sie zeigt an derselben Stelle die Arbeit, die sie gestartet hat (Läufe, Lieferungen, Prozesse).

## Intent {#intent}

Ein Intent ist eine Claude-Code- oder Codex-Session in einem eigenen Worktree, die Specrails prüfen und liefern kann. Ihr baut die Änderung gemeinsam im Chat, während dein Branch unberührt bleibt. Wenn es passt, macht **Übergeben** aus dem Gebauten eine Spec, prüft sie und bereitet einen Pull Request vor.

Vor jeder Spec einigt sich der Agent mit dir auf einen *Intent*: eine kurze Karte mit dem Problem, dem Ergebnis und woran du erkennst, dass es funktioniert hat. Auf dieser Karte wählst du **Erkunden** (eine Intent-Session) oder **Delegieren** (der Agent schreibt die Spec und eine Rail baut sie). Siehe [Intent-Modus](../missions/6-intent-mode.md).

## Spec {#spec}

Eine Spec ist der schriftliche Auftrag für eine Änderung: ein Titel, was und warum, und Akzeptanzkriterien. Denk an den Prompt, den du in eine Session einfügen würdest, nur gespeichert, versioniert und prüfbar. Rails bauen Specs und prüfen das Ergebnis an ihren Kriterien. Siehe [Specs und Backlog](../specs/1-specs-and-the-backlog.md).

## Rail {#rail}

Eine Rail ist eine wiederverwendbare Pipeline, die eine Spec baut und liefert. Sie führt einen Loop in einem isolierten Worktree aus und endet in einem Pull Request oder einem lokalen Merge, über den du entscheidest. Mehrere Rails laufen parallel, jede auf ihrer eigenen Kopie des Repositorys. So kannst du Arbeit über Nacht laufen lassen und sie morgens prüfen, in der App oder auf dem Handy. Siehe [Rails und Jobs](../pipeline/1-rails-and-jobs.md).

## Loop {#loop}

Ein Loop ist das Rezept, dem eine Rail Schritt für Schritt folgt: zum Beispiel planen, bauen, prüfen und reviewen. Sonst würdest du das Prompt für Prompt in eine Session tippen. Nutze die eingebauten Loops oder baue eigene unter **Loops**. Siehe [Loop Builder](../pipeline/5-the-loop-builder.md).

## Board {#board}

Das Board zeigt deine Specs und Rails nebeneinander, wie eine Aufgabenliste, die die Arbeit auch erledigt. Mission ist zum Reden da, das Board zum Überblicken. Du wechselst oben in der Seitenleiste. Siehe [Mission und Board](5-the-dashboard-tour.md).

## Was wann erscheint {#interface-level}

Eine neue Installation beginnt als Chat: eine Mission mit deinem Repository, wie in deiner CLI. Der Rest erscheint, sobald er nützlich wird:

- **Specs und das Board**: sobald es eine Spec gibt (der Agent schreibt eine, oder dein Repository hat schon welche).
- **Rails und Jobs**: sobald eine Spec auf einer Rail liegt oder etwas gelaufen ist.
- **Intent**: wenn der Agent dir zum ersten Mal einen anbietet, meist wenn du eine Änderung isoliert oder parallel bauen lassen willst.
- **Loops**: sobald du einen Loop baust oder ein Loop gelaufen ist.

Einmal geöffnet, bleibt es sichtbar. Um sofort alles zu sehen, wähle **Alles anzeigen** unten in der Seitenleiste oder **Einstellungen ▸ Darstellung ▸ Oberfläche ▸ Alles anzeigen**. Eine Installation, die schon genutzt wurde, behält die vollständige Oberfläche. MCP-Clients ändern dieselbe Einstellung mit `specrails_settings` (Abschnitt `interface`).

Die Hinweise „Du kommst von Claude Code oder Codex?“ erscheinen je einmal, wenn du einem Begriff zum ersten Mal begegnest. **Tipps wieder anzeigen** in denselben Einstellungen holt sie zurück.
