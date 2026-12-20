# Deine erste Mission

Eine Mission ist ein Gespräch mit einem Agenten über dein Projekt. Du sagst, was du willst; der Agent liest das Projekt, legt es mit dir als Spec fest und baut es.

## Eine starten

Wähle **Neue Mission** oder auf dem Board **Neue Spec**: Beides öffnet ein Gespräch im Projekt. Prüfe vor dem Senden:

- **Das Projekt**, an dem der Agent arbeitet.
- **Den Agenten**: Claude, Codex, Gemini, Kimi oder eine [lokale Engine](../integrations/1-ai-providers.md), mit Modell und Aufwand. Jede Mission behält ihre eigenen; du kannst sie jederzeit ändern, und `/model` und `/effort` tun das direkt im Nachrichtenfeld.

## Dem Agenten einen brauchbaren Auftrag geben

Beschreibe das Ergebnis, nicht die Lösung. Zum Beispiel: „Wer sein Passwort vergisst, kommt nicht mehr hinein. Klär mit mir, was als fertig gilt, bevor du etwas baust.“ Nenne Grenzen, bestehendes Verhalten und woran du das Ergebnis messen wirst.

Im Nachrichtenfeld:

- **@** verweist auf eine Datei oder eine Spec; `@spec:` und `@file:` grenzen die Liste ein. Hat dein Projekt mehrere Repositorys, achte auf den Repository-Namen, wenn Dateien gleich heißen.
- **/** zeigt die Befehle: `/model`, `/effort`, `/plan`, `/compact` (oder `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` und `/help`.
- **+** hängt Dateien oder eine Browser-Aufnahme an. Hänge nie Passwörter oder Schlüssel an.

## Vom Gespräch zur Spec

Solange ihr festlegt, was gebaut werden soll, liest der Agent nur: Er kann deinen Code ansehen, aber nicht ändern. Weiß er genug, schreibt er eine **Intent**-Karte. Du korrigierst sie, nimmst ihre Kriterien an und speicherst sie als Spec. Siehe [vom Intent zur Spec](2-from-intent-to-spec.md).

Ist die Spec gespeichert, wird sie in genau diesem Gespräch gebaut, mit dir (**Live bauen**), oder vom Agenten allein (**Auf einem Rail starten…**). Siehe [live oder allein](../building/1-live-or-alone.md).

## Während der Agent arbeitet

Eine Nachricht, die du sendest, während der Agent arbeitet, wird für den nächsten Zug eingereiht. Um den Agenten jetzt zu korrigieren, nutze **Steuern** an der wartenden Nachricht. **Esc** unterbricht den Zug. Siehe [einreihen und steuern](3-steering-and-receipts.md).

**Plan** zeigt die Aufgabenliste des Agenten, während er vorankommt, und jeder Tool-Aufruf erscheint als Zeile, die du öffnen kannst.

Weiter: [vom Intent zur Spec](2-from-intent-to-spec.md).
