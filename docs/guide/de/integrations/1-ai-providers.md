# Einen KI-Anbieter verbinden {#ai-providers}

Specrails arbeitet mit der KI, die du schon hast: einer Coding-CLI, die auf deinem Computer angemeldet ist (Claude Code, Codex, Gemini oder Kimi), oder einem Modell, das du selbst betreibst. Dein Konto beim Anbieter und seine Abrechnung bleiben deine.

## Eine CLI verbinden

1. Installiere die CLI nach ihrer offiziellen Anleitung und melde dich mit dem Konto an, das du nutzen willst.
2. Öffne **Einstellungen ▸ KI-Anbieter**. Specrails findet die CLIs auf diesem Computer und zeigt, ob jede angemeldet ist.
3. Wähle Anbieter, Modell und Aufwand in jeder Mission. Die Spec, die sie festlegt, wird mit denselben gebaut.

Angemeldet zu sein garantiert kein Kontingent für den nächsten Aufruf. Schlägt ein Aufruf wegen der Anmeldung oder einer alten Version fehl, behebe das, bevor du etwas baust.

## Sehen, wie viel von deinem Abo übrig ist

Die Statusleiste zeigt pro Anbieter einen kleinen Ring, der sich füllt, während du dein Abo nutzt. Klicke darauf für jedes Nutzungsfenster und wann es zurückgesetzt wird. **Einstellungen ▸ Abonnementnutzung** zeigt dasselbe ausführlicher. Die Zahlen enthalten auch, was du außerhalb von Specrails nutzt.

## Eine lokale Engine hinzufügen

Eine lokale Engine ist jeder Server mit einem OpenAI-kompatiblen Endpunkt.

1. Wähle in **Einstellungen ▸ KI-Anbieter** **Anbieterverbindungen anzeigen** und dann **Lokale Engine hinzufügen**.
2. Gib eine ID und die **API-Basis-URL** ein, zum Beispiel `http://127.0.0.1:11434/v1`.
3. Braucht der Server einen Schlüssel, gib den **Namen** der Umgebungsvariable ein, die ihn enthält. Specrails speichert den Schlüssel nie.
4. Drücke **Verbindung testen**. Es listet die Modelle auf, die der Server anbietet.
5. Wähle ein **Standardmodell** und speichere.

Die Engine steht dann in Missionen zur Verfügung.

- **Kontextfenster (Tokens)** muss der echten Größe deines Servers entsprechen. Missionen brauchen ein großes: 64k Tokens oder mehr.
- **Agenten-Schleife** ist **Kompakt** für kleine Modelle (unter etwa 30B) oder **Frei** für starke. **Empfohlen für kleine Modelle** setzt die Optionen, die mit 7–14B-Modellen am besten funktionieren.
- **Kosten** bleiben unbekannt, solange du keine Preise einträgst; dann sind sie als geschätzt markiert.
- Anhänge funktionieren mit lokalen Engines nicht.

Die Qualität hängt vom Modell ab. Probier es an einer kleinen Spec live aus, bevor du ihm eine ganze Änderung allein überlässt.

Meldet die App, dass die Variable nicht gesetzt ist, liegt das daran, dass eine App, die aus dem Dock, dem Finder oder dem Startmenü geöffnet wird, die Variablen deiner Shell nicht sieht. Setze sie systemweit oder starte Specrails aus einem Terminal, in dem sie gesetzt ist.

## Was deinen Computer verlässt

Specrails behält seine Aufzeichnungen auf deinem Computer. Der Anbieter, den du wählst, erhält die Nachrichten, Dateien und Verweise, die eine Anfrage braucht. Eine lokale Engine erhält sie auf deinem eigenen Server.

Die Projekte, die du in ein Cloud-Profil legst, gehen auch an Specrails Cloud, verschlüsselt. Siehe [was mitgeht und was nicht](../cloud/1-profiles.md#what-travels).

Anbieter unterscheiden sich darin, was sie unterstützen, etwa den Denkaufwand oder das Steuern einer laufenden Antwort. Siehe [Konnektoren und Sub-Agenten in Missionen](../missions/6-organize-missions.md).
