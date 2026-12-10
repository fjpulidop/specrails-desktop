# Specrails von einer anderen KI aus steuern {#mcp-server}

Der Specrails-MCP-Server lässt einen KI-Assistenten wie Claude Code oder Codex mit Specrails arbeiten: deine Projekte lesen, Specs schreiben, Rails starten und die Arbeit verfolgen. Der Agent in deinen Missionen nutzt dieselben Tools.

## Claude Code oder Codex verbinden

Specrails MCP ist standardmäßig an. Öffne **Einstellungen ▸ MCP** und klicke neben Claude Code oder Codex auf **Verbinden**, oder führe einen Befehl im Terminal aus:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails trägt sich in die eigene Konfiguration des Clients ein, sichert die Datei, schreibt kein Zugriffstoken und prüft die Verbindung sofort. Den Befehl mehrmals auszuführen schadet nicht. Starte danach eine neue Sitzung in Claude Code oder Codex. **Befehl kopieren** gibt dir den Befehl des Clients, falls du ihn lieber selbst ausführst. Für andere Assistenten drücke unter **Client-Konfiguration** auf **Konfiguration kopieren**; sie enthält kein Token.

`specrails-desktop mcp status` zeigt, welche Clients installiert und verbunden sind. Funktioniert etwas nicht, führe `specrails-desktop mcp doctor` aus. Es prüft die App, die Datei mit dem Zugriffstoken, die Bridge und das Node, das sie ausführt, den Eintrag jedes Clients und eine echte Verbindung und nennt für jedes Problem die Lösung. Es ändert nichts. Klicke nach einem Node-Upgrade noch einmal auf **Verbinden**, wenn dein Assistent Specrails nicht mehr findet.

## Festlegen, was ein Assistent darf

**Einstellungen ▸ MCP** hält verbundene Assistenten unter vier Berechtigungsstufen. **Lesen** ist immer an; **Schreiben**, **KI starten** (Rails und Läufe starten, die Geld kosten) und **Destruktiv** sind standardmäßig an, und du kannst jede davon ausschalten. Ein Aufruf, der eine ausgeschaltete Stufe braucht, wird mit einer Meldung abgelehnt, die sie nennt. Diese Stufen bestimmen auch, was [Companion](4-mobile-companion.md) darf. Der Agent in deinen Missionen folgt seiner eigenen [Berechtigungsstufe](6-agent-chat.md).

**Vor dem Ausgeben fragen** (im selben Panel) ist der Betrag, ab dem ein Assistent dich fragen muss, bevor er bezahlte Arbeit startet; Merges, Pull Requests und Löschungen fragen immer. Mit **Vereinfachte MCP-Tools** an (Standard) bekommen Assistenten einen kompakten Satz von 15 Tools, mit vorgeschlagenen nächsten Schritten und Antworten in deiner Sprache. Auch deine Missionen nutzen diesen Satz.

Jede Entscheidung erreicht dich als kurzes Menü, die empfohlene Option steht zuerst. Vor etwas Unumkehrbarem oder bezahlter Arbeit über deinem Limit zeigt der Assistent eine Vorschau und fragt nach; dein Ja gilt nur für genau diese Aktion. Der MCP-Server steckt in der App und lauscht nur auf deinem Rechner, deshalb muss Specrails laufen; wenn du das Fenster schließt, läuft es im Tray weiter.

## Eigene MCP-Server in Missionen nutzen

**Externe MCP-Server**, ebenfalls unter **Einstellungen ▸ MCP**, machen deine eigenen Server für den Agenten in deinen Missionen verfügbar. Setze bei einem Anbieter einen Haken, um ihn einzuschalten, oder nutze **Benutzerdefiniert hinzufügen**. Missionen nutzen diese Tools, ohne vorher zu fragen. Füge also nur Server hinzu, denen du vertraust.

## Nur für Agenten: den Client verbinden

Bittet dich eine Person, dich zu verbinden, lies die [eigene Anleitung zur MCP-Verbindung](https://specrails.dev/for-agents/mcp.md). Sie behandelt das Verbinden mit einem Befehl, die manuelle Registrierung für Claude Code und Codex, die Prüfung und die Fehlersuche. Die Webversion ist reines Markdown und braucht kein JavaScript.

Lass Specrails laufen. In die Client-Konfiguration gehört kein Token. Eine Registrierung allein beweist keine Verbindung: Schließe `initialize`, `tools/list` und einen lesenden Aufruf ab, etwa `specrails_overview` mit `{"action":"app"}`.

### Mit mehreren Repositorys arbeiten

Ein Projekt hat ein Backlog. Eine Spec kann mehrere Repositorys nennen, und derselbe Pfad in zwei Repositorys ist nicht dieselbe Datei. Nutze Rails und Loops, um mehrere Repositorys zu ändern.

### Einen Intent steuern

Ein Agent kann einen ganzen Intent führen. `intent_start` sendet seine Nachricht als ersten Turn. `intent_add_repository` fügt dem Intent ein Repository hinzu, und `intent_launch_order` hält die Reihenfolge der Pull Requests der Repositorys fest. `intent_hand_off` und `intent_relaunch` akzeptieren `options.verifyInCi`, um die Verifikation der CI zu überlassen, wenn eine Prüfung hier nicht laufen kann. Die Vorschau der Übergabe nennt die Repositorys ohne Prüfung.

### Das Ergebnis lesen

Ein Aufruf, der zurückkehrt, beweist nicht, dass die Aktion gelungen ist: Lies seine Fehler und Kennungen. Rate nie eine ID oder einen Pfad aus einem alten Gespräch.
