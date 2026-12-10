# Einen KI-Anbieter verbinden {#ai-providers}

Specrails arbeitet mit der KI, die du schon hast: eine Coding-CLI, bei der du auf deinem Computer angemeldet bist, etwa Claude Code oder Codex, oder ein Modell, das du selbst betreibst. Dein Anbieterkonto und seine Abrechnung bleiben deine.

## Eine CLI verbinden

1. Installiere die CLI nach ihrer offiziellen Anleitung und melde dich mit dem Konto an, das du nutzen willst.
2. Öffne **Einstellungen ▸ KI-Anbieter**. Specrails findet die CLIs auf diesem Computer und zeigt, ob jede angemeldet ist.
3. Wähle Anbieter und Modell in einer Mission oder auf einer Rail.

Angemeldet zu sein garantiert kein Kontingent für den nächsten Aufruf. Schlägt ein Aufruf wegen der Anmeldung oder einer alten Version fehl, behebe das, bevor du wieder Arbeit startest.

## Sehen, wie viel von deinem Tarif übrig ist

Die Statusleiste zeigt pro Anbieter einen kleinen Ring, der sich füllt, je mehr du von deinem Abo nutzt. Klicke darauf für jedes Nutzungsfenster und wann es zurückgesetzt wird. **Einstellungen ▸ Abonnementnutzung** zeigt dasselbe genauer. Die Zahlen enthalten auch, was du außerhalb von Specrails nutzt.

## Eine lokale Engine hinzufügen

Eine lokale Engine ist jeder Server mit einem OpenAI-kompatiblen Endpunkt, zum Beispiel Ollama, llama.cpp, LM Studio oder vLLM.

1. Wähle unter **Einstellungen ▸ KI-Anbieter** zuerst **Anbieterverbindungen anzeigen** und dann **Lokale Engine hinzufügen**.
2. Gib eine ID und die **API-Basis-URL** ein, zum Beispiel `http://127.0.0.1:11434/v1`.
3. Braucht der Server einen Schlüssel, gib den **Namen** der Umgebungsvariablen ein, die ihn enthält. Specrails speichert den Schlüssel nie.
4. Drücke **Verbindung testen**. Die Liste zeigt die Modelle, die der Server anbietet.
5. Wähle ein **Standardmodell** und speichere.

Die Engine steht dann in Rails, Add Spec und Missionen zur Verfügung.

- Das **Kontextfenster (Tokens)** muss der echten Größe deines Servers entsprechen. Missionen brauchen ein großes: 64k Tokens oder mehr.
- Die **Agenten-Schleife** ist **Kompakt** für kleine Modelle (unter etwa 30B) oder **Frei** für starke. **Empfohlen für kleine Modelle** setzt die Optionen, die mit 7–14B-Modellen am besten funktionieren.
- Die **Kosten** bleiben unbekannt, solange du keine Preise einträgst; dann sind sie als geschätzt markiert.
- Agentenprofile, eigene Rollen und Anhänge funktionieren mit lokalen Engines nicht.

Die Qualität hängt vom Modell ab. Probiere es in einer Explore-Sitzung aus, bevor du ihm eine ganze Umsetzung gibst.

Meldet die App, dass die Variable nicht gesetzt ist, liegt das daran, dass eine App, die aus dem Dock, dem Finder oder dem Startmenü geöffnet wurde, die Variablen deiner Shell nicht sieht. Setze sie systemweit oder starte Specrails aus einem Terminal, das sie hat.

## Was deinen Computer verlässt

Specrails speichert seine Aufzeichnungen auf deinem Computer. Der Anbieter, den du wählst, erhält die Nachrichten, Dateien und Verweise, die eine Anfrage braucht. Eine lokale Engine erhält sie auf deinem eigenen Server.

Anbieter unterscheiden sich darin, was sie unterstützen, etwa Denkaufwand oder das Lenken einer Antwort während sie läuft. Siehe [eine Engine pro Rail wählen](../pipeline/4-picking-an-engine-per-rail.md) und [Konnektoren und Sub-Agenten in Missionen](6-agent-chat.md).
