# Einreihen, steuern und die Prüfungen verstehen

Du kannst die nächste Nachricht vorbereiten, während ein Agent arbeitet, oder ihn sofort steuern. Eine Nachricht zu senden stoppt den Agenten nie.

## Einreihen oder steuern

Wer während eines Laufs sendet, reiht die Nachricht für den nächsten Turn ein. Wartende Nachrichten bieten **Steuern**, Löschen und **Bearbeiten**. Bei leerem Eingabefeld wandern **↑**/**↓** auch durch die Warteschlange, sodass du eine eingereihte Nachricht an Ort und Stelle bearbeiten kannst; nach dem Löschen einer Nachricht erscheint einige Sekunden lang **Rückgängig**. Das Bearbeiten nutzt das Eingabefeld, damit Verweise, Anhänge und Entwurf wiederhergestellt werden können. Sobald die Zustellung läuft, sind diese Aktionen deaktiviert, damit keine Eingabe geändert wird, die der Agent vielleicht schon erhalten hat.

Bei Claude und Codex erhält der Agent eine gesteuerte Nachricht, während er arbeitet. Andere Engines erhalten sie am nächsten sicheren Punkt oder zu Beginn des nächsten Turns. Steuern macht nicht rückgängig, was der Agent schon getan hat.

## Die Zustellbestätigungen lesen

| Symbol | Bedeutung |
| --- | --- |
| Ein grauer Haken | **An Agent gesendet**: Die Zustellung wird vorbereitet |
| Zwei graue Haken | **An Agent übergeben**: Die Nachricht ist angekommen |
| Zwei grüne Haken | **Vom Agenten gelesen**: Der Agent hat bestätigt, dass er die Nachricht gelesen hat |

Halte die Maus über die Bestätigung, um ihre Erklärung zu sehen. Eine spätere Antwort des Modells beweist nicht automatisch, dass eine Korrektur gelesen wurde. **Übergabe unbestätigt** wird nicht stillschweigend erneut gesendet; sieh dir die Nachricht an, bevor du entscheidest, was du noch einmal sendest.

Nutze **Stopp**, wenn der Agent aufhören soll zu arbeiten.

Um zu begrenzen, was der Agent allein tun darf, ändere seine [Berechtigungsstufe](1-first-mission.md#permission-levels).

## Tastatur und Befehle

**Esc** unterbricht den laufenden Zug: Eine Meldung bietet kurz **Rückgängig** an, ein zweites **Esc** stoppt ihn sofort. **⌘↵** (Strg+Enter unter Windows und Linux) sendet auch bei offenem Menü, und **⌘K** (Strg+K) setzt den Cursor zurück in das Eingabefeld.

Tippe **/** am Anfang des Eingabefelds für Befehle: `/model`, `/effort`, `/plan`, `/compact` (oder `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` und `/help`. Jeder andere Text, der mit **/** beginnt, geht unverändert an den Agenten. Tippe **@**, um eine Datei, eine Spec oder einen Lauf zu erwähnen: `@spec:`, `@run:` und `@file:` grenzen die Liste ein, und die Buchstaben müssen nur in der richtigen Reihenfolge stehen (`@agcomp` findet `AgentComposer.tsx`).

Während der Agent arbeitet, erscheint jeder Tool-Aufruf als Zeile mit seiner Dauer; wähle sie aus, um die ganze Eingabe und Ausgabe zu sehen. Dateiänderungen zeigen ihren Diff direkt an.
