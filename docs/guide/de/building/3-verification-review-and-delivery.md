# Verifizierung, Review und Lieferung

Eine Spec ist fertig, wenn Specrails ihre Lieferung annimmt, nicht wenn der Agent es sagt. Das Liefern geht durch dasselbe Tor, live oder allein, und hält beim ersten Schritt an, der fehlschlägt, und sagt genau, was fehlt.

1. **Jedes Kriterium hat seinen Nachweis**, oder einen Hinweis, wenn du es beurteilst.
2. **Eine vollständige Verifizierung** des aktuellen Inhalts besteht, ohne neue Fehler.
3. **Ein unabhängiges Review** gegen die Spec genehmigt sie.
4. **Eine saubere Lieferung**: Specrails committet die Arbeit, pusht den Branch und öffnet einen Pull-Request-Entwurf.

## Nachweis jedes Kriteriums

Für jedes Kriterium hält der Agent fest, wie es gezeigt wird:

- **Ein Test**: der Befehl, der ihn ausführt. Er muss bestehen, wenn er festgehalten wird, und noch einmal auf dem endgültigen Inhalt.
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

Die Checks des Projekts sind die Befehle unter **Projekteinstellungen ▸ Verifizierungsbefehle**. Sind keine festgelegt, nutzt Specrails die Checks, die es im Repository findet, und sonst die, die der Agent vorschlägt; die Lieferung sagt es dann. Siehe [die Checks und Regeln deines Projekts](../settings/7-existing-projects.md).

## Review

Das Review findet nur auf Inhalt statt, der seine Checks besteht. Ein anderer Agent, der nichts ändern kann, liest die Spec mit ihren Kriterienänderungen und Entscheidungen, den Diff, die Verifizierung und den Nachweis jedes Kriteriums. Er nutzt das Modell, das das Projekt für Reviews wählt; standardmäßig Anbieter und Modell des Gesprächs, das die Spec baut.

Er antwortet mit Befunden (`R1`, `R2`…), jeder an ein Kriterium, eine Rahmenbedingung, etwas, worum niemand gebeten hat, oder einen Defekt gebunden, und jeder als **Blockiert** oder **Hinweis** markiert. Er prüft auch, ob jeder Nachweis sein Kriterium wirklich zeigt, ob keine Kriterienänderung das Verlangte absenkt, und was die Änderung außerhalb der Spec berührt hat, etwa bestehende Tests, die sie geändert oder entfernt hat.

Es gibt ein vollständiges Review, danach bis zu zwei Review-Runden, die nur auf das Geänderte und die früheren Befunde schauen. Hinweise halten die Lieferung nie auf; sie kommen in den Pull Request. Sind die Reviews aufgebraucht und blockiert ein Befund noch:

- **Live** entscheidest du: **Mit sichtbaren Befunden liefern** oder mit dem Agenten weiterarbeiten.
- **Allein** liefert das Rail den Entwurf mit den Befunden ganz oben aufgelistet.

## Lieferung

Beim Liefern wird nur die Arbeit committet (keine der eigenen Dateien von Specrails), der Branch der Spec gepusht und in jedem Repository ein Pull-Request-Entwurf geöffnet. Specrails schreibt die Beschreibung aus der Spec: jedes Kriterium mit seinem Nachweis, Entscheidungen, Kriterienänderungen, Reparaturen außerhalb der Spec, was schon vorher fehlschlug, was erst beim zweiten Versuch bestand und was du dir noch ansehen solltest.

- Ein Repository ohne Remote wird auf seinem lokalen Branch geliefert, und die Spec sagt, auf welchem.
- Erneut zu liefern nach weiterer Arbeit fügt demselben Pull Request Commits hinzu. Der Verlauf wird nie umgeschrieben.
- Nach einer allein gebauten Lieferung beobachtet das Rail die Checks des Pull Requests und behebt sie, oder einen Konflikt mit dem Basis-Branch, innerhalb desselben Limits. Wenn die Checks bestehen, ist das Rail beendet.

Specrails mergt nie einen Pull Request: Das tust du oder deine Reviewer. Wird er gemergt, schließt sich die Spec von selbst. **Lieferung zurücknehmen** schließt den Pull Request; die Arbeit bleibt, und die Spec wartet gestoppt darauf, wieder aufgenommen zu werden.
