# Regeln und Limits

Eine allein gebaute Spec ist die Spec plus ihre Regeln, und nichts weiter. Alles andere klärt der Agent selbst; würde Weitermachen bedeuten, eine Regel zu brechen, stoppt er und sagt, welche. Nur du änderst die Regeln: Der Agent, der die Spec baut, kann es nicht.

## Die Regeln eines Rails

| Regel | Was sie bedeutet | Standard |
| --- | --- | --- |
| **Limit** | Die längste Zeit, die der Agent an dieser Spec arbeiten darf, und das Meiste, das er dafür ausgeben darf. Wartezeit auf ein Nutzungslimit oder das Netzwerk zählt nicht | Vier Stunden Arbeit, kein Limit für Ausgaben |
| **Der Rechner** | Kein sudo, keine Systemkonfiguration, keine blinden Downloads, keine Zugangsdaten. Werkzeuge installiert er nur für den aktuellen Benutzer | Streng |
| **Messlatte halten** | Er besteht nie, indem er Tests löscht oder abschaltet oder einen Schwellenwert senkt. Ein falscher Test wird korrigiert, und er sagt es | An |
| **Was nur ein Mensch hat** | Schlüssel, Konten, Zahlungen, Berechtigungen anderer. Er stoppt und sagt, was er braucht | Er stoppt |
| **Kein Fortschritt** | Derselbe Fehler immer wieder: zuerst eine Warnung, den Ansatz zu ändern, dann stoppt er | Eine Warnung bei der dritten Wiederholung, ein Stopp bei der sechsten |
| **Specrails-Fehler** | Wenn Specrails selbst versagt, versucht er es erneut und stoppt dann. Er umgeht es nie | Ein neuer Versuch |

Live gelten dieselben Regeln, nur dass es live kein Limit für Zeit oder Ausgaben gibt, sofern du keines setzt.

## Die Regeln einer Spec ändern

Jede Regel lässt sich für eine Spec ändern: bevor sie auf ein Rail geht (**Limits…** beim Intent, **Allein bauen lassen…** bei einer gespeicherten Spec), mit **Mit mehr Spielraum erneut starten…** oder mit **Regeln ändern**. Einige Beispiele:

- **Limit**: mehr, weniger oder keines.
- **Der Rechner**: **Nur für diese Spec erlaubt**, eine Zeile pro Installation oder Zugriff, die sie braucht. Erlaube lieber etwas Bestimmtes, als die ganze Regel zu lockern: Es ist dein Computer, und niemand schaut zu.
- **Messlatte halten**: aus, für eine Spec, die eine Funktion samt ihren Tests entfernt.
- **Was nur ein Mensch hat**: **Vorab mitgegeben**, eine Zeile pro Sache, die sie brauchen wird, und wo sie zu finden ist.
- **Kein Fortschritt**: **Warnen bei** und **Stoppen bei** ändern oder die Regel ausschalten.
- **Specrails-Fehler**: mehr **Neue Versuche**.

Jede Änderung wird in die Spec geschrieben, als **für diese Spec geändert** markiert und erscheint in ihrem Pull Request.

## Die Standards des Projekts

Jede neue Spec beginnt mit den Regeln des Projekts. Ändere sie unter **Projekteinstellungen ▸ Regeln ▸ Regeln eines Rails**, oder setze beim Starten einer Spec das Häkchen bei **Diese Regeln auch für die nächsten Specs dieses Projekts verwenden**. **Zurück zu denen von Specrails** stellt die Standards wieder her.

## Ausgabenlimits

Das Limit der Spec gilt nur für diese Spec. Tägliche, wöchentliche und monatliche [Ausgabenlimits](../insights/1-spend-and-limits.md#daily-budget) für das Projekt und für die ganze App gelten darüber hinaus. Solange eines aufgebraucht ist:

- Rails warten (**Wartet darauf, dass ein Ausgabenlimit zurückgesetzt oder erhöht wird**) und machen von selbst weiter, sobald es zurückgesetzt wird oder du es erhöhst.
- Eine Spec allein zu starten wird abgelehnt.
- Live bauen geht weiter: Du bist ja dabei.

## Die Leitplanken, die sich nie ändern

Manches sind keine Regeln, sondern die Art, wie Specrails gebaut ist, live oder allein: Während des Festlegens kann der Agent nichts ändern; er baut nur in seiner eigenen Arbeitskopie; er kann keine Spec speichern, ihre Regeln nicht ändern, kein Kriterium ohne bestehenden Nachweis als erfüllt markieren und sein eigenes Review nicht genehmigen; und nur Specrails committet, pusht und öffnet den Pull Request. Siehe auch die [Sicherheitsrichtlinie für Agenten](6-agent-safety-policy.md).
