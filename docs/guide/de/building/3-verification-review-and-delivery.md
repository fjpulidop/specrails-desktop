# Verifizierung, Review und Lieferung

Eine Spec ist fertig, wenn Specrails ihre Lieferung annimmt, nicht wenn der Agent es sagt. Das Liefern geht durch dasselbe Tor, live oder allein, und hält beim ersten Schritt an, der fehlschlägt, und sagt genau, was fehlt.

1. **Jedes Kriterium hat seinen Nachweis**, oder einen Hinweis, wenn du es beurteilst.
2. **Eine vollständige Verifizierung** des aktuellen Inhalts ist bestanden, ohne neue Fehler.
3. **Ein unabhängiges Review** gegen die Spec genehmigt sie.
4. **Eine saubere Lieferung**: Specrails committet die Arbeit, pusht den Branch und öffnet einen Pull-Request-Entwurf.

## Nachweis jedes Kriteriums

Für jedes Kriterium hält der Agent fest, wie es gezeigt wird:

- **Ein Test**: der Befehl, der ihn ausführt. Er muss erfolgreich durchlaufen, wenn er festgehalten wird, und noch einmal auf dem endgültigen Inhalt.
- **Ein Beleg**: ein Befehl, dessen Ausgabe es zeigt, oder eine Aufnahme. Specrails bewahrt die Ausgabe außerhalb deines Repositorys auf.
- **Ein Hinweis**, für ein Kriterium, das du beurteilst: wo du nachsehen sollst und was du sehen solltest. Die Lieferung listet ihn für dich auf.

Welcher Test welches Kriterium belegt, steht in der Spec, nicht in deinem Code: Deine Tests tragen keine Specrails-Namen.

## Verifizierung

Die Verifizierung führt die Checks des Projekts und den Nachweis jedes Kriteriums auf dem Inhalt aus, wie er ist. Jeder Fehler kommt eingeordnet, damit du unterscheiden kannst, was die Änderung kaputt gemacht hat und was schon kaputt war:

| Klasse | Was sie bedeutet | Hält die Lieferung auf? |
| --- | --- | --- |
| Ein Fehler dieser Änderung | Die Änderung hat es kaputt gemacht | Ja |
| Schlug schon vorher fehl | Es schlägt auf dem Ausgangscode genauso fehl | Nein; es wird gemeldet |
| Beim zweiten Versuch bestanden | Es schlug fehl und bestand dann beim erneuten Ausführen | Nein; es wird gemeldet |
| Konnte auf diesem Rechner nicht starten | Auf diesem Computer fehlt etwas | Ja; der Agent repariert den Rechner |

Inhalt, der sich seit der letzten Verifizierung nicht geändert hat, wird nicht erneut verifiziert: Das letzte Ergebnis gilt. **Letzte Verifizierung** im Spec-Panel sagt, ob es den Inhalt noch so beschreibt, wie er jetzt ist.

Die Checks des Projekts sind die Befehle unter **Projekteinstellungen ▸ Prüfbefehle**. Sind keine festgelegt, nutzt Specrails die Checks, die es im Repository findet, und sonst die, die der Agent vorschlägt; die Lieferung sagt es dann. Siehe [die Checks und Regeln deines Projekts](../settings/7-existing-projects.md).

## Review

Ein anderer Agent, der nichts ändern kann, liest die Spec mit ihren Kriterienänderungen und Entscheidungen, den Diff und den Nachweis jedes Kriteriums. Er kann anfangen, sobald die Arbeit und ihre Tests geschrieben sind, während der Agent, der sie gebaut hat, sie noch ausprobiert; was sich danach ändert, wird ebenfalls gelesen, und geliefert wird nur, wenn genau dieser Inhalt seine Checks besteht. Er nutzt das Modell, das das Projekt für Reviews wählt; standardmäßig Anbieter und Modell des Gesprächs, das die Spec baut.

Er antwortet mit Befunden (`R1`, `R2`…), jeder an ein Kriterium, eine Rahmenbedingung, etwas, worum niemand gebeten hat, oder einen Defekt gebunden, und jeder als **Blockiert** oder **Hinweis** markiert. Zwei Dinge blockieren: eine Spec, die nicht erfüllt ist, und alles, was jemandem schadet, der das Ergebnis benutzt, auch wenn kein Kriterium es nennt (ein falscher Betrag, eine doppelte Bestellung, etwas, das verloren geht oder das andere zu sehen bekommen, eine Sackgasse, etwas Erfundenes über die wirkliche Welt). Er prüft auch, ob jeder Nachweis sein Kriterium wirklich zeigt, ob keine Kriterienänderung das Verlangte absenkt, und was die Änderung außerhalb der Spec berührt hat, etwa bestehende Tests, die sie geändert oder entfernt hat.

Es gibt ein vollständiges Review, danach bis zu zwei Review-Runden, die nur auf das Geänderte und die früheren Befunde schauen. Ein Hinweis blockiert nie. Was in einer Minute behoben ist, bringt der Agent vor der Lieferung in Ordnung, auch wenn er allein baut; der Rest kommt in den Pull Request, mit Begründung, wenn er etwas so gelassen hat. Sind die Reviews aufgebraucht und blockiert ein Befund noch:

- **Live** entscheidest du: **Mit sichtbaren Befunden liefern** oder mit dem Agenten weiterarbeiten.
- **Allein** liefert das Rail den Entwurf mit den Befunden ganz oben aufgelistet.

## Lieferung

Beim Liefern wird nur die Arbeit committet (keine der eigenen Dateien von Specrails), der Branch der Spec gepusht und in jedem Repository ein Pull-Request-Entwurf geöffnet. Specrails schreibt die Beschreibung aus der Spec: jedes Kriterium mit seinem Nachweis, Entscheidungen, Kriterienänderungen, Reparaturen außerhalb der Spec, was schon vorher fehlschlug, was erst beim zweiten Versuch bestand und was du dir noch ansehen solltest.

- Der Agent erfindet nichts über die wirkliche Welt, was jemand lesen wird. Eine Adresse, eine Telefonnummer, ein Preis oder ein Rechtstext, den niemand angegeben hat, bleibt leer; der Pull Request sagt es ganz oben, und es steht auch neben dem Knopf **Mergen**. Sag dem Agenten, was dort stehen soll, oder trage es selbst ein und drücke **Ist eingetragen**.
- Ein Repository ohne Remote wird auf seinem lokalen Branch geliefert, und die Spec sagt, auf welchem.
- Bei einem Repository, das nicht auf GitHub liegt, wird der Branch gepusht, und das ist die Lieferung: Einen Pull Request gibt es nicht.
- Erneut zu liefern nach weiterer Arbeit fügt demselben Pull Request Commits hinzu. Der Verlauf wird nie umgeschrieben.
- Hast du es gesehen und willst noch etwas, sag es im Gespräch. Es kommt zuerst mit deinen Worten als Kriterium in die Spec und wird dann gebaut, nachgewiesen und im selben Pull Request geliefert.
- Wird nach einer Live-Lieferung weitergearbeitet, zeigt die Spec **Erneut liefern**. Jede Lieferung öffnet eine weitere Review-Runde, die das Korrigierte ansieht: Ein behobener Befund wird geschlossen, statt offen hinauszugehen.
- Nach einer allein gebauten Lieferung beobachtet das Rail die Checks des Pull Requests und behebt sie, oder einen Konflikt mit dem Basis-Branch, innerhalb desselben Limits. Wenn die Checks bestanden sind, ist das Rail beendet.

## Mergen {#merging}

Sobald sie geliefert ist, sagt das Spec-Panel, ob GitHub ihren Pull Request jetzt hineinlässt, und bietet **Mergen** an. Der Agent mergt nie: Das tust du, hier oder auf GitHub.

- **Mergen** ist nur aktiv, wenn sich jeder Pull Request der Spec mergen lässt: Seine Checks sind bestanden, er lässt sich sauber mergen, und das Repository verlangt nichts weiter.
- Nachdem du bestätigt hast, mergt Specrails genau den Commit, dessen Checks bestanden sind (wurde seitdem etwas gepusht, lehnt GitHub ab), hebt bei einem Entwurf vorher den Entwurfsstatus auf und nutzt einen Merge-Commit, wo das Repository einen erlaubt. Der Branch wird behalten oder gelöscht, wie es das Repository vorgibt. Die Spec schließt sich sofort.
- Solange er sich noch nicht mergen lässt, sagt die Zeile, warum, und fragt GitHub alle dreißig Sekunden erneut ab.
- Was ihr Agent in Ordnung bringen kann, bittet ihn der Knopf in der eigenen Mission der Spec zu erledigen: **Konflikte lösen** (der Basis-Branch hat sich weiterbewegt), **Prüfungen beheben** (ein Check schlägt fehl) oder **Aktualisieren** (das Repository verlangt es vor dem Mergen). Der Agent holt den Basis-Branch mit einem Merge herein, nie mit einem Rebase, bringt es in Ordnung und liefert erneut an denselben Pull Request; der Druck auf den Knopf ist dein Ja zu dieser Lieferung. Bis sich am Pull Request etwas tut, sagt die Zeile, dass der Agent daran arbeitet.
- Eine Genehmigung, die das Repository verlangt, oder eine andere seiner Regeln ist Sache eines Menschen: Die Zeile sagt das, ohne Knopf.

Ein Repository ohne Remote hat keinen Pull Request: **Mergen** bringt den gelieferten Branch in den, von dem er ausging, hier auf deinem Computer. Er geht genau so hinein, wie er geliefert wurde, und nichts wird veröffentlicht.

- Was du nicht committet hast, bleibt, wie es ist. Hast du Änderungen in denselben Dateien oder ist ein Merge noch nicht abgeschlossen, wird nichts angefasst, und die Zeile sagt das.
- Muss vorher etwas gelöst werden, steht in der Zeile auch der Befehl, um ihn selbst zu mergen. Ein Branch, den du von Hand mergst, schließt seine Spec ebenfalls, wenige Minuten später.

Ein auf GitHub gemergter Pull Request schließt seine Spec ebenfalls, wenige Minuten später. **Lieferung zurücknehmen** schließt den Pull Request; die Arbeit bleibt, und die Spec wartet gestoppt darauf, wieder aufgenommen zu werden.

Ein auf GitHub ohne Merge geschlossener Pull Request stoppt seine Specs wenige Minuten später (**Pull Request geschlossen**): Starte sie erneut für einen neuen Pull Request oder verwirf sie.
