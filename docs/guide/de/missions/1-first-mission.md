# Deine erste Mission

Eine Mission ist ein Gespräch mit einem Agenten über dein Projekt. Du sagst, was du willst; der Agent liest das Projekt, legt es mit dir als Spec fest und baut es.

## Eine starten

Wähle **Neue Mission** oder auf dem Board **Neue Spec**: Beides öffnet ein Gespräch im Projekt. Prüfe vor dem Senden:

- **Das Projekt**, an dem der Agent arbeitet.
- **Den Agenten**: Claude, Codex, Gemini, Kimi oder eine [lokale Engine](../integrations/1-ai-providers.md), mit Modell und Aufwand. Jede Mission behält ihre eigenen; du kannst sie jederzeit ändern, und `/model` und `/effort` tun das direkt im Nachrichtenfeld.

## Dem Agenten einen brauchbaren Auftrag geben

Beschreibe das Ergebnis, nicht die Lösung. Zum Beispiel: „Wer sein Passwort vergisst, kommt nicht mehr hinein. Ich will, dass man das allein lösen kann, ohne uns zu schreiben.“ Nenne Grenzen, bestehendes Verhalten und woran du das Ergebnis messen wirst.

Im Nachrichtenfeld:

- **@** verweist auf eine Datei oder eine Spec; `@spec:` und `@file:` grenzen die Liste ein. Hat dein Projekt mehrere Repositorys, achte auf den Repository-Namen, wenn Dateien gleich heißen.
- **/** zeigt die Befehle: `/model`, `/effort`, `/plan`, `/compact` (oder `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` und `/help`.
- **+** hängt Dateien oder eine Browser-Aufnahme an. Hänge nie Passwörter oder Schlüssel an.

## Vom Gespräch zur Spec

Solange ihr festlegt, was gebaut werden soll, liest der Agent nur: Er kann deinen Code ansehen, aber nicht ändern. Weiß er genug, zeigt er dir einen **Intent** auf einer Karte: was stimmt, wenn es fertig ist, was du entscheidest und was er macht, wenn du nichts sagst. Du änderst, was du willst, und sagst einmal Ja. Siehe [vom Intent zur Spec](2-from-intent-to-spec.md).

Dein Ja speichert ihn als Spec und lässt ihn bauen. **Jetzt bauen** macht es in genau diesem Gespräch, mit dir; **Allein bauen lassen** legt ihn auf ein Rail, und du machst hier mit etwas anderem weiter. Siehe [live oder allein](../building/1-live-or-alone.md).

## Während der Agent arbeitet

In einer Mission eines Projekts erreicht eine Nachricht, die du während der Arbeit des Agenten sendest, ihn beim nächsten Schritt. Soll eine bis zum nächsten Zug warten, beginne sie mit `/queue`. **Esc** unterbricht den Zug. Siehe [einreihen und steuern](3-steering-and-receipts.md).

**Plan** zeigt die Aufgabenliste des Agenten, während er vorankommt. Was der Agent schreibt, siehst du, während er es schreibt, und was er zwischen zwei Texten tut, steht in einer einzigen Zeile, die du öffnen kannst.

Weiter: [vom Intent zur Spec](2-from-intent-to-spec.md).
