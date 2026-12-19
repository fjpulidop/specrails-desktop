# Ketten

Eine Kette sind mehrere gespeicherte Specs in einer Reihenfolge, die auf einmal gestartet werden. Sie werden nacheinander auf einem Branch gebaut und enden in einem Pull Request, mit einem Abschnitt pro Spec.

## Eine Kette bilden

- **Aus einem Plan.** In einer Mission kann der Agent mehrere Intents in einer Reihenfolge vorlegen. Sobald alle gespeichert sind, ist der Plan bereit, als Kette gestartet zu werden.
- **Von Hand.** Wähle bei einer gespeicherten Spec **Zu einer Kette hinzufügen…** und dann eine **Kette** oder eine **Neue Kette** mit ihrem Namen.

Ketten erscheinen über den [Rails](1-live-or-alone.md#rails-list), jede als Karte: ihre Specs in Reihenfolge, wie viele fertig sind und wo sie steht (**Startbereit**, **In Arbeit**, **Wartet auf ihre Prüfungen**, **Eine Spec hat angehalten**, **Angehalten** oder **Fertig**). Jede Spec zeigt ihren Platz, etwa **2/3**, und die wartende zeigt **Wartet auf #12**.

Auf der Karte kannst du sie **Umbenennen**, eine Spec **Nach oben** oder **Nach unten** verschieben, eine Spec **Aus der Kette nehmen** oder die Kette **Auflösen**: Ihre Specs bleiben, wie sie sind, jede für sich.

## Sie starten

**Starten…** öffnet ein Blatt mit den Regeln für jede Spec, die noch nicht begonnen hat. Es gibt kein Limit für die ganze Kette: Jede Spec hat ihr eigenes. Dann:

- Jede Spec wird allein von einem neuen Agenten gebaut, der nur diese Spec bekommt, in ihrem eigenen Gespräch.
- Die nächste beginnt, wenn die vorherige geliefert ist und ihre Checks bestehen (oder sie keine hat). Sie wartet nicht darauf, dass du mergst.
- Alle teilen sich dieselbe Arbeitskopie und denselben Branch, sodass zwischen ihnen nichts neu installiert wird. Was eine Spec nicht committet hat, wird auf einem eigenen Branch beiseitegelegt, bevor die nächste beginnt.
- Jede Spec geht durch ihr eigenes Tor: ihre Nachweise, eine Verifizierung von allem und ein Review dessen, was sie geändert hat.

## Wenn etwas dazwischenkommt

- **Eine Spec stoppt**: Die dahinter warten; eine Kette überspringt nie eine. Nimm sie wieder auf oder starte sie erneut; sobald sie geliefert ist, geht die Kette von selbst weiter. Verwirfst du sie, wird ihre Arbeit auf einem eigenen Branch beiseitegelegt; die Kette macht dort weiter, wo sie war.
- **Anhalten** verhindert, dass neue Specs beginnen. Die, die schon arbeitet, macht weiter. **Erneut starten** setzt die Kette fort.
- Schreibst du in das Gespräch der Spec, die gerade gebaut wird, geht sie wie immer live weiter; die Kette wartet auf sie.

Die Specs der Kette schließen sich von selbst, wenn ihr Pull Request gemergt wird.
