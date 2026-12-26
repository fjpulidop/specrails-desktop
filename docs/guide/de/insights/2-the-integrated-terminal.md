# Das Projekt-Terminal verwenden {#integrated-terminal}

Das integrierte Terminal gibt dir eine eigene Shell neben deinen Missionen und deinem Board.

## Das Terminal öffnen

Außerhalb einer Mission drückst du **Cmd+J** (**Ctrl+J** unter Windows und Linux) oder nutzt den Schalter am rechten Ende der Statusleiste. Du kannst bis zu zehn Sitzungen pro Projekt behalten, jede in einem eigenen Tab, den du umbenennen kannst. Sie starten im Projektordner mit deinem Shell-Profil und laufen weiter, wenn du das Panel ausblendest, den Tab oder das Projekt wechselst; nur das Schließen einer Sitzung beendet sie. Der Zustand des Panels wird pro Projekt gemerkt, und **Cmd+F** durchsucht den Verlauf.

Innerhalb einer Mission ist das Terminal ein Tab der Mission, kein unteres Panel, und die Statusleiste hat keinen Schalter dafür. Nutze die Terminal-Schaltfläche in der Titelleiste der Mission oder **Cmd+J** (**Ctrl+J**), um zwischen Terminal und Gespräch zu wechseln. **+** öffnet ein weiteres, ein Doppelklick auf den Tab benennt es um, und das Schließen beendet seine Sitzung. Solange die Mission eine Spec baut, starten neue Terminals in der Arbeitskopie dieser Spec, sonst im Projektordner. Die Tabs einer Mission werden nach dem Beenden der App nicht wiederhergestellt. Die Schaltfläche **▶** an einem Befehl in einer Antwort führt ihn direkt dort aus und zeigt seine Ausgabe in einem Kasten darunter, wo du ihn anhalten oder in einem Terminal-Tab öffnen kannst.

Die Befehle einer Mission laufen in einem Terminal, demselben, das **Cmd+J** öffnet: Eine Variable oder ein Ordner, den einer setzt, ist für den nächsten da und auch für das, was du selbst eingibst. Solange einer weiterläuft, etwa ein Server, läuft der nächste in einem weiteren Terminal, das im selben Ordner und mit denselben Umgebungsvariablen startet. Beim Anhalten wird der Befehl gebeten, sich zu beenden, wie mit **Ctrl+C**; drücke noch einmal, um ihn zwangsweise zu beenden. Das Terminal bleibt in beiden Fällen. Wenn du es schließt, beginnt der nächste Befehl in einem neuen.

## Das Verzeichnis prüfen

Prüfe das ausgewählte Projekt, das Repository und das aktuelle Verzeichnis, bevor du einen Befehl ausführst. In einem Projekt mit mehreren Repositorys können ähnliche relative Pfade auf unterschiedlichen Code zeigen. Ein außerhalb einer Mission geöffnetes Terminal folgt nicht der Arbeitskopie einer Spec: Um dir anzusehen, was ein Agent gerade baut, wechsle mit `cd` in diese Arbeitskopie.

Nutze die dokumentierten Entwicklungs- und Prüfbefehle des Projekts. Halte lang laufende Dienste sichtbar und stoppe den Prozess, den du gestartet hast, wenn du ihn nicht mehr brauchst.

## Dienste von Agenten beobachten

Für einen Server, den ein Agent gestartet hat, öffne [Prozesse](4-background-processes.md). Diese Ansicht behält begrenzte Logs und die Identität des Prozesses, auch nachdem der Live-Chip verschwunden ist.

Terminalausgaben und Prozesslogs können Anwendungsdaten oder Geheimnisse enthalten. Sieh sie dir an, bevor du sie kopierst oder an einen anderen Dienst anhängst.
