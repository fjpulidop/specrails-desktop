# Das Projekt-Terminal verwenden {#integrated-terminal}

Das integrierte Terminal gibt dir eine eigene Shell neben deinen Missionen und deinem Board.

## Öffnen

Drücke **Cmd+J** (**Ctrl+J** unter Windows und Linux) oder nutze den Schalter am rechten Ende der Statusleiste. Du kannst bis zu zehn Sitzungen pro Projekt behalten, jede in einem eigenen Tab, den du umbenennen kannst. Sie starten im Projektordner mit deinem Shell-Profil und laufen weiter, wenn du das Panel ausblendest, Tabs oder das Projekt wechselst; nur das Schließen einer Sitzung beendet sie. Der Zustand des Panels wird pro Projekt gemerkt, und **Cmd+F** durchsucht den Scrollback.

## Das Verzeichnis bestätigen

Prüfe das gewählte Projekt, das Repository und das aktuelle Verzeichnis, bevor du einen Befehl ausführst. In einem Projekt mit mehreren Repositorys können ähnliche relative Pfade auf verschiedenen Code zeigen. Ein Terminal-Tab folgt nicht automatisch einem Lieferungs-Worktree oder einem anderen Repository, das du anderswo ausgewählt hast.

Nutze die dokumentierten Entwicklungs- und Verifikationsbefehle des Projekts. Lass lang laufende Dienste sichtbar und beende den Prozess, den du gestartet hast, wenn du ihn nicht mehr brauchst.

## Dienste beobachten, die ein Agent gestartet hat

Für einen Server, der über die Hintergrundwerkzeuge der Mission gestartet wurde, öffne [Prozesse](4-background-processes.md). Diese Ansicht behält begrenzte Logs und die Prozessidentität, auch wenn der Live-Chip verschwunden ist.

Terminalausgaben und Prozess-Logs können Anwendungsdaten oder Geheimnisse enthalten. Prüfe sie, bevor du sie kopierst oder an einen anderen Dienst anhängst.
