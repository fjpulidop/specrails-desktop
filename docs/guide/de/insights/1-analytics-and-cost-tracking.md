# Sehen, was du ausgibst

Analytics zeigt, wohin deine KI-Ausgaben fließen, und lässt dich Limits dafür setzen.

## Die Analytics-Seite lesen

Die Seite **Analytics** eines Projekts zählt jeden KI-Aufruf in diesem Projekt: Rails, Loops und Jobs, das Schreiben von Specs, Dateizusammenfassungen, Fehleranalysen sowie die Mission- und Intent-Turns, die ans Projekt angeheftet sind. Missionen ohne angeheftetes Projekt zählen nur in der Ansicht für alle Projekte. Jeder Aufruf gehört zu einer von fünf Kategorien, die sagen, wofür er ausgegeben wurde: **Umsetzung**, **Missionen**, **Specs**, **Code** und **Support**.

Von oben nach unten findest du:

- **Ausgaben**: die Summe für den Zeitraum, verglichen mit dem davor.
- **Wofür das Geld ausgegeben wurde** und **Täglicher Verlauf**.
- **Nach Provider** und **Modelle**.
- **Budget**.
- **Top-Specs**: die teuersten.
- **Alle Aufrufe**: jeder KI-Aufruf, einer pro Zeile.
- **Weitere Aufschlüsselungen**: Zeit bis zur Entscheidung, Loop-Wirtschaftlichkeit und weitere Vergleiche.

Filtere oben nach Zeitraum, Kategorie und Engine. Das Exportmenü lädt mit denselben Filtern eine Zusammenfassung oder jede Zeile als CSV oder JSON herunter. Die Kosten einer Spec stehen unter ihrem Titel. Für alle Projekte zusammen wähle in der Titelleiste **Analytics aller Projekte**.

## Gleiches mit Gleichem vergleichen

Sieh dir Anbieter, Modell, Dauer, Tokens und Kosten des Laufs an, soweit verfügbar. Ein nicht verfügbarer Betrag heißt nicht, dass der Lauf kostenlos war. Geschätzte Kosten (bei Engines, die sie nicht melden) sind als solche markiert, und wenn jede Engine über ein Abo läuft, ist die Summe eine Schätzung auf API-Basis, kein abgebuchtes Geld. Abos von Anbietern, Kontolimits und Gebühren externer Tools sind getrennt vom lokalen Verlauf von Specrails.

Vergleiche Läufe mit ähnlichem Umfang und ähnlichen Abnahmekriterien. Rechne Wiederholungen und Review-Arbeit mit: Ein günstiger erster Versuch kann zu einem teureren Endergebnis führen. Fehlgeschlagene und abgebrochene Läufe bleiben aus den Kostendurchschnitten heraus, zählen aber in der Run-Summe und der Fehlerquote.

## Budget festlegen {#daily-budget}

Öffne die **Analytics** eines Projekts und gehe zu **Budget**. Du kannst festlegen:

- **Tages-, Wochen- und Monatslimits**, für dieses Projekt oder für die ganze App. Sie folgen deiner lokalen Zeit.
- **Ein Limit pro Lauf.** Ein Lauf pausiert und fragt dich, wenn seine eigenen Kosten den Betrag erreichen.

Lass ein Feld leer, wenn es kein Limit geben soll. Es gilt das niedrigere von Projekt- und App-weitem Limit.

Ist ein Limit erreicht, pausiert die Warteschlange, Rails starten nicht, und ein laufender Loop hält zwischen den Schritten an. Dann bietet dir die Liste Offen **Limit erhöhen** an. Ein Loop, der nur auf das Tageslimit wartet, macht am nächsten Tag von selbst weiter.

Das Limit pro Lauf wird vor jedem KI-Schritt geprüft, ein sehr teurer Schritt kann es also trotzdem überschreiten. **Prognose zum Monatsende** und **Was wäre, wenn: mit einem anderen Modell berechnen** sind Schätzungen. Bei einem Abo zeigt das Panel statt Dollar Turns und Abo-Limits.

## Die Limits deines Anbieters prüfen

Die Limits deines Anbieters sind davon getrennt, und alles, was du mit diesem Konto nutzt, zählt, auch außerhalb von Specrails. Die Statusleiste und **Einstellungen ▸ Abonnementnutzung** zeigen jedes Nutzungsfenster und wann es zurückgesetzt wird. Siehe [KI-Anbieter](../integrations/1-ai-providers.md).
