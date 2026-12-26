# Specrails von einer anderen KI aus steuern {#mcp-server}

Mit dem MCP-Server von Specrails kann ein KI-Assistent wie Claude Code oder Codex mit Specrails arbeiten: deine Projekte lesen, Specs festlegen und bauen und der Arbeit folgen. Der Agent in deinen Missionen nutzt dieselben Tools.

## Claude Code oder Codex verbinden

Specrails MCP ist standardmäßig an. Öffne **Einstellungen ▸ MCP** und klicke neben Claude Code oder Codex auf **Verbinden**, oder führe einen Befehl in einem Terminal aus:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails trägt sich in die eigene Konfiguration des Clients ein, legt eine Sicherung der Datei an, schreibt kein Zugriffstoken und prüft die Verbindung sofort. Den Befehl erneut auszuführen schadet nicht. Starte danach eine neue Sitzung von Claude Code oder Codex. **Befehl kopieren** gibt dir den eigenen Befehl des Clients, falls du ihn lieber selbst ausführst. Für andere Assistenten drücke **Konfiguration kopieren** unter **Client-Konfiguration**; sie enthält kein Token.

`specrails-desktop mcp status` zeigt, welche Clients installiert und verbunden sind. Funktioniert etwas nicht, führe `specrails-desktop mcp doctor` aus. Es prüft die App, die Token-Datei, die Bridge und das Node, das sie ausführt, den Eintrag jedes Clients und eine echte Verbindung, und nennt für jedes Problem die Lösung. Es ändert nichts. Findet dein Assistent Specrails nach einem Node-Upgrade nicht mehr, klicke erneut auf **Verbinden**.

## Festlegen, was ein Assistent darf

**Einstellungen ▸ MCP** ordnet verbundene Assistenten vier Berechtigungsstufen zu. **Lesen** ist immer an; **Schreiben**, **KI starten** (Specs bauen und andere Arbeit, die Geld kostet) und **Destruktiv** sind standardmäßig an, und du kannst jede davon ausschalten. Ein Aufruf, der eine ausgeschaltete Stufe braucht, wird mit einer Meldung abgelehnt, die sie nennt. Diese Stufen legen auch fest, was der [Companion](4-mobile-companion.md) darf.

**Vor dem Ausgeben fragen** (im selben Panel) ist der Betrag, ab dem ein Assistent dich fragen muss, bevor er bezahlte Arbeit startet; Lieferungen, Pull Requests und Löschungen fragen immer. Assistenten bekommen einen kompakten Satz von 11 Tools, mit vorgeschlagenen nächsten Schritten und Antworten in deiner Sprache. Deine Missionen nutzen diesen Satz ebenfalls.

Jede Entscheidung erreicht dich als kurzes Menü mit der empfohlenen Option zuerst. Vor allem, was sich nicht rückgängig machen lässt, oder bezahlter Arbeit über deinem Limit zeigt der Assistent eine Vorschau und fragt; dein Ja gilt nur für genau diese Aktion. Der MCP-Server lebt in der App und lauscht nur auf deinem Rechner, Specrails muss also laufen; wenn du das Fenster schließt, läuft es auf einem Mac in der Menüleiste weiter, unter Windows und Linux im Infobereich.

Mit einem Cloud-Profil kann ein Assistent auch sehen, was deine anderen Computer tun, und ihnen Arbeit geben. Jedes Mal braucht er dein Ja, um einen Computer hereinzulassen, [einem anderen etwas aufzutragen](../cloud/3-ask-another-computer.md), hier mit dem weiterzumachen, was dieser gerade baut, ein Projekt aus der Cloud zu entfernen und ein Profil oder das Konto zu löschen. Dass ein Computer Aufträge annimmt, schaltest du nur in seinem eigenen Fenster ein.

## Eigene MCP-Server in Missionen nutzen

**Externe MCP-Server**, ebenfalls in **Einstellungen ▸ MCP**, macht deine eigenen Server für den Agenten in deinen Missionen verfügbar. Hake einen Anbieter an, um einen einzuschalten, oder nutze **Benutzerdefiniert hinzufügen**. Missionen nutzen diese Tools, ohne dich vorher zu fragen, füge also nur Server hinzu, denen du vertraust.

## Nur für Agenten: deinen Client verbinden

Bittet eine Person einen Agenten, sich zu verbinden, lies das [eigene Runbook zur MCP-Verbindung](https://specrails.dev/for-agents/mcp.md). Es behandelt das Verbinden mit einem Befehl, die manuelle Registrierung für Claude Code und Codex, die Prüfung und die Fehlerbehebung. Die Webversion ist reines Markdown und braucht kein JavaScript.

Lass Specrails laufen. In die Client-Konfiguration gehört kein Token. Die Registrierung allein beweist keine Verbindung: Schließe `initialize`, `tools/list` und einen reinen Leseaufruf ab, etwa `specrails_overview` mit `{"action":"app"}`.

### Mit mehreren Repositorys arbeiten

Ein Projekt besitzt einen Satz Specs. Eine Spec kann mehrere Repositorys nennen, und derselbe Pfad in zwei Repositorys ist nicht dieselbe Datei.

### Eine Spec festlegen und bauen

Das Gespräch einer Mission legt einen Intent fest; mit deinem Ja wird er zu einer Spec. Ein Agent baut sie dann, live in diesem Gespräch oder allein auf einem Rail mit seinen Regeln, und die Lieferung durchläuft eine Prüfung jedes Kriteriums und ein unabhängiges Review. Ein Assistent liest eine Spec mit `specrails_specs` (`record`) und wartet mit `specrails_wait` auf sie; das Ja und jede Änderung der Spec bleiben deine Sache.

### Das Ergebnis lesen

Ein Aufruf, der zurückkehrt, beweist nicht, dass die Aktion gelungen ist: Lies seine Fehler und Kennungen. Rate nie eine ID oder einen Pfad aus einem alten Gespräch.
