# Die Änderung prüfen und liefern

Wenn ein Lauf endet, wartet seine Arbeit in einer Lieferung auf dich. Sieh dir an, was sich geändert hat und wie es geprüft wurde, und entscheide dann, was damit geschieht. Nichts erreicht dein Projekt oder GitHub, bis du es sagst.

## Entscheiden, was mit einer Lieferung passiert {#pr-decision}

Die Lieferungskarte zeigt eine Hauptschaltfläche für den nächsten Schritt und **Review**, das das Review-Paket öffnet. Der Rest steht unter **Weitere Aktionen**.

| Aktion | Was sie tut |
| --- | --- |
| **PR erstellen** | Pusht den Branch und öffnet einen Entwurfs-Pull-Request |
| **Veröffentlichen** | Öffnet den Entwurfs-Pull-Request für das Review deines Teams |
| **Lokal integrieren** | Führt das Ergebnis in deinen Integrationsbranch auf diesem Computer zusammen. Kein GitHub nötig; du bestätigst vorher |
| **Branch auschecken** | Legt den Branch in deinen Projektordner, damit du ihn ausprobieren kannst |
| **Verwerfen** | Schließt die Lieferung und gibt ihre Specs ans Backlog zurück. Du bestätigst vorher |

Specrails führt nie einen Pull Request zusammen: Das machst du oder machen deine Reviewer in GitHub.

Ein Lauf öffnet normalerweise einen neuen Pull Request. Um seine Arbeit zu einem schon offenen hinzuzufügen, wähle vor dem Start auf der Rail **Neuer PR** und wähle den Pull Request aus oder tippe seine Nummer. Der Lauf arbeitet auf diesem Branch und pusht dorthin. Pull Requests aus Forks lassen sich nicht verwenden.

## Das Review-Paket lesen

**Übersicht** enthält das Urteil, die Entscheidungsschaltflächen und diese Abschnitte, soweit sie zutreffen:

- **Worauf achten**: die kurze Liste des KI-Reviewers mit Risiken, Code, den kein Test abdeckt, und Prüfungen, die nur ein Mensch machen kann. Fang hier an.
- **Merge-Vorschau**: ob sich die Änderung noch sauber zusammenführen lässt.
- **Menschliche Prüfung nötig**: Projektregeln, die keine automatische Prüfung verifizieren kann.
- **Nachgewiesene Anforderungen**: wie viele Anforderungen der Spec ein bestandener Test belegt.
- **Ableitung**: bei einer Änderung, die in [Intent](6-intent-mode.md) gebaut wurde, wie viel davon die Spec erklärt.
- **Vor dem Annehmen ansehen**: Warnungen, etwa Abhängigkeiten, die sich nicht installieren ließen, eine niedrige Reviewer-Bewertung, Code ohne Tests oder **Lokal nicht verifiziert**.
- **Was du wolltest**, **Was getan wurde**, **Was der Agent getan hat** und **Wie es geprüft wurde**. Der letzte hält auseinander, was Specrails gemessen hat, was die KI gemeldet hat und was der Reviewer bewertet hat.

Lies **Keine saubere Lieferung** mit Sorgfalt: Die Änderung hat bestanden, aber auf schwächerer Grundlage. Eine Prüfung kann fehlgeschlagen und beim erneuten Lauf bestanden haben, eine Prüfung kann auf deine Entscheidung hin weggelassen worden sein, oder die Änderung wurde integriert, ohne sie noch einmal zu prüfen.

**Änderungen** zeigt jede geänderte Datei, im Layout **Vereint** oder **Geteilt**, mit den Anmerkungen des Reviewers unter den Zeilen, auf die sie sich beziehen. Wähle Zeilen aus und wähle **Änderung beim Agenten anfragen**, um die Notiz in der Spec für ihren nächsten Lauf zu speichern. Die Schaltfläche „In … öffnen“ öffnet die Datei in dem Editor, den du unter **Einstellungen ▸ Code** gewählt hast. Mit `j` / `k` wechselst du zwischen Dateien, mit `n` / `p` zwischen Anmerkungen und mit `v` markierst du eine Datei als angesehen.

Willst du jetzt etwas geändert haben, wähle in der Übersicht **Änderungen erbitten** und beschreibe es. Der Agent macht auf demselben Branch weiter und aktualisiert diese Lieferung. **Verwerfen** wirft sie weg.

## Wenn sich der Basisbranch bewegt hat

Specrails prüft jede Lieferung gegen ihren Basisbranch, wie er jetzt ist, ohne deinen Ordner anzufassen. Es sagt dir, wenn die Änderung mit der Basis kollidiert, wenn sie mit der Lieferung einer anderen Rail kollidiert und um wie viele Commits sich die Basis bewegt hat. Dafür ist Git 2.38 oder neuer nötig.

- **Konflikte.** Bietet das Paket **Lösen und prüfen** an, löst ein Agent den Konflikt in der eigenen Kopie der Lieferung und führt die Prüfungen erneut aus. Die ursprüngliche Lieferung bleibt verfügbar, und du entscheidest weiterhin, ob du integrierst.
- **Die Basis hat dieselben Dateien geändert.** **Lokal integrieren** hält an und sagt, dass das kombinierte Ergebnis nie verifiziert wurde. Wähle **Aktualisieren und prüfen**, um die Lieferung auf den neuesten Stand zu bringen und erneut zu prüfen, oder **Trotzdem integrieren**.

## Lokal integrieren mit nicht committeten Änderungen

Du brauchst keinen sauberen Ordner. Änderungen, die die gelieferten Dateien nicht berühren, bleiben, wo sie sind. Sich überschneidende Änderungen werden in einem Git-Stash gesichert und danach zurückgelegt. Gibt es beim Zurücklegen einen Konflikt, bleibt die Integration bestehen, der Stash wird behalten, und die Karte bietet **Meine Änderungen wiederherstellen** an.

## Den Pull Request grün halten {#pr-ci}

Nachdem du aus einer Mission einen Pull Request erstellt hast, bietet das Gespräch an, seine CI zu überwachen und zu reparieren. Wähle **Starten** oder nutze später auf der Lieferung **CI / Konflikte reparieren**. Der Loop **PR-CI reparieren** wartet auf die Prüfungen, repariert die fehlschlagenden, löst Konflikte mit dem Basisbranch, verifiziert auf deinem Computer und pusht in denselben Pull Request, bis die Prüfungen bestehen.

Er pusht nie mit Force, schwächt keine Prüfung ab, veröffentlicht, mergt oder schließt den Pull Request nicht. Wenn er nicht fertig wird, hält er an und sagt, warum.

## Wenn ein Lauf dir eine Frage stellt {#run-questions}

Ein Lauf kann anhalten, um dich zu fragen, statt zu raten, in der Mission, in der Liste Offen, auf der Rail und im Lauffenster. Während er wartet, kostet er nichts. Die üblichen Fragen:

- **Eine Prüfung schlägt immer wieder fehl** oder besteht nur manchmal: eine andere Korrektur versuchen, die Prüfungen erneut ausführen oder stoppen.
- **Der Reviewer hat nach den automatischen Korrekturen noch Einwände**: noch eine Runde zulassen oder stoppen.
- **Die Änderung tut etwas, worum niemand gebeten hat** (Intent): als Anforderung behalten, zurücknehmen oder zum Intent zurückgehen.
- **Eine Prüfung kann auf diesem Computer nicht laufen**: den Computer in Ordnung bringen und sie erneut ausführen oder diese Prüfung weglassen. Wird sie weggelassen, zählt die Lieferung als schwächerer Nachweis.

Wähle eine Option oder schreibe deine eigene Antwort.

## Mehrere Repositorys

Jedes Repository hat seine eigene Lieferung und seinen eigenen Pull Request, und du entscheidest über jeden einzeln. Hängt einer von einem anderen ab, liefere der Reihe nach: Wer zuerst liefern will, wird mit **Erst die Pull Requests mergen, von denen er abhängt** abgelehnt. Du kannst es mit **Trotzdem ausliefern** trotzdem erzwingen.

## Wenn eine Lieferung blockiert ist

Lies den Grund auf der Karte, löse ihn und nutze die Schaltfläche, die sie anbietet, etwa **Erneut versuchen**. Lösche nicht den Worktree des Laufs, damit die Karte verschwindet: Er kann die einzige Kopie der Arbeit enthalten.
