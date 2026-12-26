# Einreihen, steuern und die Zustellbestätigungen lesen

Du kannst die nächste Nachricht vorbereiten, während ein Agent arbeitet, oder ihn sofort steuern. Eine Nachricht zu senden stoppt den Agenten nie.

## Einreihen oder steuern

In einer Mission eines Projekts fließt, was du während der Arbeit des Agenten schreibst, in das ein, was er gerade tut: Er liest deine Nachricht beim nächsten Schritt, ohne anzuhalten. Soll eine Nachricht bis zum nächsten Zug warten, beginne sie mit `/queue`. In einer Mission ohne Projekt wartet alles, was du währenddessen sendest, auf den nächsten Zug.

Wartende Nachrichten bieten **Steuern**, Löschen und **Bearbeiten**. Bei leerem Nachrichtenfeld wandern **↑**/**↓** auch durch die Warteschlange, sodass du eine eingereihte Nachricht an Ort und Stelle bearbeiten kannst; nach dem Löschen einer Nachricht erscheint einige Sekunden lang **Rückgängig**. Sobald die Zustellung läuft, sind diese Aktionen deaktiviert, damit keine Eingabe geändert wird, die der Agent vielleicht schon erhalten hat.

Bei Claude und Codex erhält der Agent eine gesteuerte Nachricht, während er arbeitet. Andere Engines erhalten sie am nächsten sicheren Punkt oder zu Beginn des nächsten Zugs. Steuern macht nicht rückgängig, was der Agent schon getan hat.

Schreibst du in das Gespräch einer Spec, die gerade allein gebaut wird, holst du sie zurück ins Live-Bauen: Der Agent antwortet dir und macht nicht mehr allein weiter. Siehe [live oder allein](../building/1-live-or-alone.md).

## Die Zustellbestätigungen lesen

| Symbol | Bedeutung |
| --- | --- |
| Ein grauer Haken | **An Agent gesendet**: Die Zustellung wird vorbereitet |
| Zwei graue Haken | **An Agent übergeben**: Die Nachricht ist angekommen |
| Zwei grüne Haken | **Vom Agenten gelesen**: Der Agent hat bestätigt, dass er die Nachricht gelesen hat |

Halte die Maus über die Bestätigung, um ihre Erklärung zu sehen. Eine spätere Antwort des Modells beweist nicht automatisch, dass eine Korrektur gelesen wurde. **Übergabe unbestätigt** wird nicht stillschweigend erneut gesendet; sieh dir die Nachricht an, bevor du entscheidest, was du noch einmal sendest.

## Tastatur und Befehle

**Esc** unterbricht den laufenden Zug: Eine Meldung bietet kurz **Rückgängig** an, ein zweites **Esc** stoppt ihn sofort. **⌘↵** (Strg+Enter unter Windows und Linux) sendet auch bei offenem Menü, und **⌘K** (Strg+K) setzt den Cursor zurück in das Nachrichtenfeld.

Tippe **/** am Anfang des Nachrichtenfelds für Befehle: `/model`, `/effort`, `/plan`, `/compact` (oder `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` und `/help`. Jeder andere Text, der mit **/** beginnt, geht unverändert an den Agenten. Tippe **@**, um eine Datei oder eine Spec zu erwähnen: `@spec:` und `@file:` grenzen die Liste ein, und die Buchstaben müssen nur in der richtigen Reihenfolge stehen (`@agcomp` findet `AgentComposer.tsx`).

Während der Agent arbeitet, siehst du, was er schreibt, während er es schreibt. Was er zwischen zwei Texten tut, steht in einer einzigen Zeile: was er gelesen, ausgeführt und bearbeitet hat und wie lange es gedauert hat. Öffne sie, um jeden Schritt mit seiner Ein- und Ausgabe zu sehen. Bei bearbeiteten Dateien stehen dort auch die Änderungen.

Eine lange Antwort, die auf einmal ankommt, bleibt bei ihrer ersten Zeile stehen, damit du sie von Anfang an lesen kannst; **Zum Ende** bringt dich nach unten. Scrollst du nach oben, bleibt das Gespräch dort, wo du es gelassen hast. Bilder siehst du direkt im Gespräch: die, die du anhängst, in deiner Nachricht, und die, die der Agent aus den Dateien deines Projekts zeigt, in seiner Antwort. Klicke auf ein Bild, um es ganz zu sehen.
