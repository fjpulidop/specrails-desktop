# Das Projekt-Terminal verwenden {#integrated-terminal}

Das integrierte Terminal gibt dir eine eigene Shell neben deinen Missionen und deinem Board.

## Es öffnen

Drücke **Cmd+J** (**Ctrl+J** unter Windows und Linux) oder nutze den Schalter am rechten Ende der Statusleiste. Du kannst bis zu zehn Sitzungen pro Projekt behalten, jede in einem eigenen Tab, den du umbenennen kannst. Sie starten im Projektordner mit deinem Shell-Profil und laufen weiter, wenn du das Panel ausblendest, den Tab oder das Projekt wechselst; nur das Schließen einer Sitzung beendet sie. Der Zustand des Panels wird pro Projekt gemerkt, und **Cmd+F** durchsucht den Verlauf.

## Das Verzeichnis prüfen

Prüfe das ausgewählte Projekt, das Repository und das aktuelle Verzeichnis, bevor du einen Befehl ausführst. In einem Projekt mit mehreren Repositorys können ähnliche relative Pfade auf unterschiedlichen Code zeigen. Ein Terminal-Tab folgt nicht der Arbeitskopie einer Spec: Um dir anzusehen, was ein Agent gerade baut, wechsle mit `cd` in diese Arbeitskopie.

Nutze die dokumentierten Entwicklungs- und Prüfbefehle des Projekts. Halte lang laufende Dienste sichtbar und stoppe den Prozess, den du gestartet hast, wenn du ihn nicht mehr brauchst.

## Dienste von Agenten beobachten

Für einen Server, den ein Agent gestartet hat, öffne [Prozesse](4-background-processes.md). Diese Ansicht behält begrenzte Logs und die Identität des Prozesses, auch nachdem der Live-Chip verschwunden ist.

Terminalausgaben und Prozesslogs können Anwendungsdaten oder Geheimnisse enthalten. Sieh sie dir an, bevor du sie kopierst oder an einen anderen Dienst anhängst.
