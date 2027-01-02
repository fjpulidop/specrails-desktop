# Ketten

Eine Kette sind mehrere gespeicherte Specs in einer Reihenfolge, die auf einmal gestartet werden. Sie werden nacheinander auf einem Branch gebaut und enden in einem Pull Request, mit einem Abschnitt pro Spec.

## Eine Kette bilden

- **Aus einem Plan.** In einer Mission kann der Agent mehrere Intents in einer Reihenfolge vorlegen. **Den Plan bauen** nimmt alle an und beginnt mit dem ersten, dort mit dir; die anderen folgen als Kette. **Allein bauen lassen** baut alle auf einem Rail, und **Nur speichern** lässt die Kette startbereit.
- **Von Hand.** Wähle bei einer gespeicherten Spec **Zu einer Kette hinzufügen…** und dann eine **Kette** oder eine **Neue Kette** mit ihrem Namen.

Ketten erscheinen über den [Rails](1-live-or-alone.md#rails-list), jede als Karte: ihre Specs in Reihenfolge, wie viele fertig sind und wo sie steht (**Gespeichert**, **In Arbeit**, **Wartet auf ihre Prüfungen**, **Braucht deine Antwort**, **Eine Spec hat angehalten**, **Angehalten** oder **Fertig**). Jede Spec zeigt ihren Platz, etwa **2/3**, und die wartende zeigt **Wartet auf #12**. Eine Spec auf einem Rail zeigt in ihrer Zeile, was die Liste der Rails zeigt (wie ihr Rail steht, die letzte Zeile der Aufsicht, Zeit und Ausgaben), und wird darunter nicht noch einmal aufgeführt.

Auf der Karte kannst du sie **Umbenennen**, eine Spec **Nach oben** oder **Nach unten** verschieben, eine Spec **Aus der Kette nehmen** oder die Kette **Auflösen**: Ihre Specs bleiben, wie sie sind, jede für sich.

## Eine Kette starten

**Den Plan bauen…** öffnet ein Blatt mit der Wahl, wer ihre Specs baut, und den Regeln für jede Spec, die noch nicht begonnen hat. **Wer ihre Specs baut** übernimmt zunächst den Agenten der Mission, die die Kette geplant hat (Anbieter, Modell und Aufwand), oder den des Projekts bei einer von Hand gebildeten Kette; ändere ihn wie bei einer Mission. Es gibt kein Limit für die ganze Kette: Jede Spec hat ihr eigenes. Dann:

- Jede Spec wird allein von einem neuen Agenten gebaut, der nur diese Spec bekommt, in ihrem eigenen Gespräch.
- Die nächste beginnt, wenn die vorherige geliefert ist und ihre Checks bestanden sind (oder sie keine hat). Sie wartet nicht darauf, dass du mergst.
- Alle teilen sich dieselbe Arbeitskopie und denselben Branch, sodass zwischen ihnen nichts neu installiert wird. Was eine Spec nicht committet hat, wird auf einem eigenen Branch beiseitegelegt, bevor die nächste beginnt.
- Jede Spec geht durch ihr eigenes Tor: ihre Nachweise, eine Verifizierung von allem und ein Review dessen, was sie geändert hat.
- Ein Computer baut die ganze Kette. Bei einem Projekt in einem Cloud-Profil [wählst du, welcher](../cloud/3-ask-another-computer.md#where).

Eine Kette behält ihre Reihenfolge. Startest du ihre erste Spec für sich, live oder auf einem Rail, setzt das auch die Kette in Gang: Die nächsten Specs folgen auf demselben Branch. Eine spätere Spec sagt, nach welcher sie kommt, statt einen Start anzubieten, und sobald die Kette läuft, startet die Kette jede Spec selbst.

## Wenn etwas dazwischenkommt

- **Eine Spec stoppt**: Die dahinter warten; eine Kette überspringt nie eine. Nimm sie wieder auf oder starte sie erneut; sobald sie geliefert ist, geht die Kette von selbst weiter. Verwirfst du sie, wird ihre Arbeit auf einem eigenen Branch beiseitegelegt; die Kette macht dort weiter, wo sie war.
- **Braucht deine Antwort**: Die nächste Spec ist noch ein Intent, weil du zum Plan Ja gesagt hast, bevor du beantwortet hast, was sie fragt. Antworte auf ihrer Karte, und die Kette geht weiter.
- **Eine Spec wartet** auf etwas, das zurückkommt, etwa die Verbindung: Die Kette zeigt **Pausiert** und [den Grund](1-live-or-alone.md#waits) und macht dann von selbst mit ihr weiter.
- **Anhalten** verhindert, dass neue Specs beginnen. Die, die schon arbeitet, macht weiter. **Erneut starten** setzt die Kette fort.
- Schreibst du in das Gespräch der Spec, die gerade gebaut wird, geht sie wie immer live weiter; die Kette wartet auf sie.

## Eine Kette mergen

Die Mission, in der der Plan definiert wurde, sagt, wie es um ihn steht und wann er fertig ist: über dem Nachrichtenfeld, mit dem, was noch zu mergen ist. Er steht dann auch in der [Liste „Offen“](../getting-started/7-the-inbox.md), einmal.

Sobald jede Spec fertig ist, bietet die Karte **Mergen** für den Pull Request an, den sie sich teilen, oder für ihren Branch, wenn das Repository kein Remote hat, und ebenso das Panel jeder ihrer Specs: siehe [Mergen](3-verification-review-and-delivery.md#merging). Bis dahin sagt eine gelieferte Spec der Kette, dass sie mit ihrer Kette gemergt wird. Ist er gemergt, schließen sich alle ihre Specs.

Wird der Pull Request der Kette ohne Merge geschlossen, stoppt die Kette (**Gestoppt · Pull Request geschlossen**): **Kette erneut starten** baut ihre Specs der Reihe nach in einem neuen Pull Request neu, und **Kette verwerfen** gibt sie auf und verschiebt sie nach **Archiviert**.
