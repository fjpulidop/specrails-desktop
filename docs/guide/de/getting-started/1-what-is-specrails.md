# Was ist Specrails

Specrails ist eine App, die aus einer Softwareidee eine präzise Spec, eine Umsetzung und eine Lieferung macht, die du prüfen kannst. Du beginnst in Mission, wo du im Gespräch mit einem Agenten arbeitest. Das Board zeigt dasselbe Projekt als Specs und Rails. Siehe [Mission und Board](5-the-dashboard-tour.md).

## Dein erster Weg

1. Installiere die App und melde dich bei einem KI-Anbieter an.
2. Probiere das [Beispielprojekt](3-try-the-sample-project.md) aus, [füge dein eigenes Projekt hinzu](4-adding-your-first-project.md) oder [erstelle aus einer Idee ein neues Produkt](8-create-a-new-product.md).
3. Öffne eine Mission und beschreibe das Problem. Der Agent klärt mit dir einen [Intent](../missions/6-intent-mode.md), bevor er eine Spec schreibt.
4. Erkunde die Änderung mit dem Agenten oder übergib die Spec an eine Rail und sieh dir ihre Nachweise an.
5. Prüfe jedes betroffene Repository, bevor du seine Lieferung annimmst.

Eine Mission kann erkunden, Dateien ansehen, den Browser bedienen und Prozesse überwachen, nicht nur umsetzen. Eine Spec hält fest, was sich ändern muss; ein Loop legt fest, wie die Arbeit abläuft. Das sind zwei getrennte Entscheidungen.

## Was wo läuft

Specrails ist eine einzige App. Desktop bringt seine Engine mit, **Specrails Core**: Wenn du ein Projekt hinzufügst, bereitet Desktop mit Core die Workflow-Dateien vor, die dein Anbieter braucht. Der eingebaute Implement-Loop nutzt Core, um die Änderung zu planen, zu entwickeln, zu verifizieren und zu prüfen, und gibt das Ergebnis dann an Desktop zurück. Desktop kümmert sich um alles drumherum: Missionen, das Board, Worktrees, Commits, Pull Requests und den Verlauf.

Desktop und Core arbeiten über eine Coding-CLI, die du installierst und bei der du dich anmeldest (zum Beispiel Claude Code oder Codex CLI), oder über eine lokale OpenAI-kompatible Engine, die du verbindest. Ein lokaler Projektverlauf heißt nicht, dass Modellaufrufe auf deinem Rechner bleiben: Aufrufe an Anbieter und eingerichtete Integrationen können Kontext senden und Kosten verursachen.

## Core ist in Desktop eingebaut

Core ist kein eigenes Produkt. Du installierst es nicht, startest es nicht im Terminal und fügst es nicht zu deinen Repositories hinzu. Desktop enthält eine getestete Version; **Einstellungen ▸ Updates ▸ Specrails Core** zeigt die verwendete Version und spielt Core-Updates für alle deine Projekte ein. Siehe [Updates](../settings/5-updates.md).

Dieser Leitfaden beschreibt den aktuellen Arbeitsablauf des Produkts. Prüfe deine installierte Version und die [Release Notes](https://github.com/fjpulidop/specrails-desktop/releases), wenn ein Bedienelement fehlt.

Weiter mit der [Installation](2-installing-and-first-run.md) oder [deiner ersten Mission](../missions/1-first-mission.md).
