# Sehen, was du ausgibst

Analytics zeigt, wohin deine KI-Ausgaben gehen, und lässt dich Limits dafür setzen.

## Die Analytics-Seite lesen

Die Seite **Analytics** eines Projekts zählt jeden KI-Aufruf in diesem Projekt: das Bauen von Specs (der Agent, der neue Leser und der Reviewer), die an das Projekt gebundenen Missionen und Code-Erklärungen. Missionen ohne gebundenes Projekt werden nur in der Ansicht aller Projekte gezählt.

Von oben nach unten findest du:

- **Ausgaben**: die Summe für den Zeitraum, verglichen mit dem davor.
- **Wofür das Geld ausgegeben wurde** und **Täglicher Verlauf**.
- **Nach Provider** und **Modelle**.
- **Ausgabenlimits**.
- **Top-Specs**: die teuersten.
- **Alle Aufrufe**: jeder KI-Aufruf, einer pro Zeile.

Filtere oben nach Zeitraum, Kategorie und Engine. Das Exportmenü lädt eine Zusammenfassung oder jede Zeile herunter, als CSV oder JSON, mit denselben Filtern. Was eine Spec ausgegeben hat, siehst du auch in ihrem Panel, gemessen an ihrem eigenen Limit. Für alle Projekte zusammen wähle **Analytics aller Projekte** in der Titelleiste.

Mit Projekten in einem Cloud-Profil siehst du auch, [was alle deine Computer ausgegeben haben](../cloud/2-several-computers.md#spending).

Ein nicht verfügbarer Betrag ist kein kostenloser Aufruf. Geschätzte Kosten (bei Engines, die sie nicht melden) sind als solche markiert, und wenn jede Engine über ein Abo läuft, ist die Summe eine Schätzung dessen, was es bei Abrechnung pro Nutzung kosten würde, kein berechnetes Geld. Abos der Anbieter und Kosten externer Tools sind von den eigenen Aufzeichnungen von Specrails getrennt.

## Ausgabenlimits setzen {#daily-budget}

Öffne die **Analytics** eines Projekts und geh zu **Ausgabenlimits**. Setze **tägliche, wöchentliche und monatliche** Limits für dieses Projekt und für die ganze App. Sie richten sich nach deiner Ortszeit. Lass ein Feld leer für kein Limit. Es gilt das niedrigere der Limits von Projekt und App. **Einstellungen ▸ Erweitert** zeigt auch das tägliche Limit der ganzen App.

Limits zählen auf [jedem Computer getrennt](../cloud/2-several-computers.md#spending), auch bei einem Projekt in einem Cloud-Profil.

Solange ein Limit aufgebraucht ist:

- Specs, die allein gebaut werden, warten und machen von selbst weiter, sobald das Limit zurückgesetzt wird oder du es erhöhst.
- Eine Spec allein zu starten wird abgelehnt.
- Live-Bauen geht weiter: Du bist da und siehst zu.

Deine Liste **Offen** zeigt das erreichte Limit mit **Limit erhöhen**.

Jede Spec hat außerdem ihr eigenes Zeit- und Ausgabenlimit, das du beim Starten festlegst. Siehe [Regeln und Limits](../building/2-rules-and-limits.md).

**Prognose zum Monatsende** und **Was wäre, wenn: mit einem anderen Modell berechnen** sind Schätzungen. Bei einem Abo zeigt das Panel Züge und Abo-Limits statt Dollar.

## Die eigenen Limits deines Anbieters prüfen

Die Limits deines Anbieters sind davon getrennt, und alles, was du mit diesem Konto nutzt, zählt mit, auch außerhalb von Specrails. Die Statusleiste und **Einstellungen ▸ Abonnementnutzung** zeigen jedes Nutzungsfenster und wann es zurückgesetzt wird. Eine allein gebaute Spec, die eines erreicht, pausiert und macht weiter, sobald es zurückgesetzt wird. Siehe [KI-Anbieter](../integrations/1-ai-providers.md).
