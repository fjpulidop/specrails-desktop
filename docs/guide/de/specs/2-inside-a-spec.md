# In einer Spec

Eine gespeicherte Spec bewahrt, was vereinbart wurde, und, während sie gebaut wird, alles, was mit ihr passiert ist. Nichts Früheres wird umgeschrieben: Neue Fakten kommen hinzu.

## Was sie enthält

- **Was vereinbart wurde**: Titel, Ergebnis, Kriterien und wie jedes geprüft wird, deine Antworten, was beim Festlegen entschieden wurde, Problem, Rahmenbedingungen, was nicht zum Umfang gehört und, bei mehreren Repositorys, wo sie gebaut wird. Hast du im Gespräch Ja gesagt, auch deine Worte. Siehe [vom Intent zur Spec](../missions/2-from-intent-to-spec.md).
- **Entscheidungen**: was der Agent festgelegt hat, das die Spec nicht sagte, jeweils mit Begründung (`D1`, `D2`…). Ersetzt eine davon eine frühere, bleibt die frühere durchgestrichen stehen, zusammen mit der, die sie ersetzt hat.
- **Kriterienänderungen**: ein Kriterium, das hinzugefügt, geändert oder zurückgezogen wurde, mit Begründung. Was du verlangst, kommt sofort hinein, mit deinen Worten. Was der Agent live vorschlägt, wartet darauf, dass du es annimmst oder ablehnst; allein wendet er die Änderung an und hält sie fest.
- **Nachweise**: wie jedes Kriterium gezeigt wird, ein Test oder ein Beleg, oder ein Hinweis, den du beurteilst.
- **Verifizierungen und Reviews**: der letzte Durchlauf der Checks des Projekts und jeder Review-Befund.
- **Die Regeln**, unter denen sie gebaut wird, und wie lange daran gearbeitet und was ausgegeben wurde.
- **Die Lieferung**: ihr Pull Request oder der lokale Branch.

## Das Spec-Panel

Im Gespräch, das sie baut, öffnet die Zeile über dem Nachrichtenfeld das **Spec-Panel**: dasselbe Bild, das der Agent sieht.

- Jedes Kriterium und wie es steht: **Noch kein Nachweis**, **Mit Nachweis**, **Am aktuellen Inhalt verifiziert**, **Dein Urteil** oder **Zurückgezogen** durch eine Kriterienänderung.
- **Vor der Lieferung noch offen**: Kriterien ohne Nachweis, Kriterienänderungen, die auf dich warten, blockierende Befunde, nicht verifizierter oder nicht geprüfter Inhalt.
- **Letzte Verifizierung**, **Review**, **Entscheidungen und Kriterienänderungen**, **Regeln und Limit** und **Was die Aufsicht getan hat**.
- **Wartet auf dich**, ganz oben: eine Zeile für jede Sache, die du entscheiden musst.

## Was du damit tun kannst

**Weitere Aktionen** im Panel oder in ihrem Dokument:

| Aktion | Was sie tut |
| --- | --- |
| **Unterhaltung der Spec öffnen** | Führt zur Mission, die sie baut |
| **Regeln ändern** | Das Limit und die anderen [Regeln](../building/2-rules-and-limits.md) für diese Spec |
| **Zu einer Kette hinzufügen…** | Baut sie nach anderen, auf demselben Branch. Siehe [Ketten](../building/4-chains.md) |
| **Schließen** | Ihre Arbeit ist drin: Mit ihr passiert nichts mehr |
| **Lieferung zurücknehmen** | Schließt ihren Pull Request. Die Arbeit bleibt, und die Spec wartet gestoppt |
| **Verwerfen** | Lässt die Spec fallen. Ihre Arbeit bleibt, wo sie ist, und sie lässt sich wiederherstellen |
| **Wiederherstellen** | Holt eine verworfene Spec zurück |

Eine gelieferte Spec bietet **Mergen** an, sobald GitHub ihren Pull Request hineinlässt, und schließt sich direkt nach dem Mergen; wenn etwas sie aufhält, kannst du ihren Agenten bitten, das in Ordnung zu bringen. Siehe [Mergen](../building/3-verification-review-and-delivery.md#merging).

Einen Tag nachdem eine Spec geschlossen oder verworfen wurde, wird ihre Arbeitskopie von der Festplatte entfernt; alles nicht Committete wird vorher auf einem Branch beiseitegelegt. Wird die Spec wiederhergestellt und erneut gebaut, wird die Arbeitskopie wieder eingebunden. Siehe [Arbeitskopien und Ports](../building/5-checkouts-and-ports.md).

## Der Verlauf einer Spec

Am Ende des Panels zeigt **Verlauf**, was sich an der Spec geändert hat, das Neueste zuerst: wer es war, von wo aus, auf welchem deiner Computer und was. Er beginnt mit der ersten Änderung, die mit dieser Version von Specrails gemacht wurde.

**Diese Version ansehen** zeigt, was die Spec damals sagte, neben dem, was sie jetzt sagt. **Zurückholen** ist eine neue Änderung von dir, und nichts geht verloren: Ein Intent geht ganz zurück; eine gespeicherte Spec nur in ihren Kriterien, und nicht, während sie gebaut wird. Wie die Arbeit lief (Status, Nachweise, Reviews, Regeln, Lieferung), kommt nie zurück. **Neuen Intent erstellen** beginnt aus dieser Version einen anderen; das bietet eine geschlossene oder verworfene Spec an.

Wurde etwas aus Versehen eingefügt, löscht **Diese Version vergessen**, was sie sagte, und **Verlauf löschen** alles. Eine Kriterienänderung behält den Wortlaut, den sie ersetzt hat; der gehört zur Spec, nicht zu ihrem Verlauf.

In einem [Cloud-Profil](../cloud/2-several-computers.md) erreicht das keine Kopie, die ein anderer Computer schon heruntergeladen hat und nie aktualisiert: Stand dort ein Passwort, ändere es.

## Wo sie aufbewahrt wird

Jede Spec ist ein Ordner unter `~/.specrails/projects/<project>/specs/`, mit ihrem Markdown und ihren Belegen. Sie liegt nicht in deinem Repository. Siehe [wo deine Daten liegen](../settings/4-where-your-data-lives.md).
