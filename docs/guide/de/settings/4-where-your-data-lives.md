# Wissen, was du sichern musst

Dein Code und die eigenen Aufzeichnungen von Specrails liegen an verschiedenen Orten. Git schützt deinen Code. Deine Specs schützt es nicht, sichere also beides.

## Wo alles liegt

| Was | Wo | In Git? |
| --- | --- | --- |
| Dein Code | Die Ordner, die du hinzugefügt hast | Ja |
| Die schriftliche Aufzeichnung, was jede Änderung leisten muss (OpenSpec) | `openspec/` in deinem Repository | Ja, wenn du es committest |
| Dein Backlog: jede Spec mit Status und Labels | `~/.specrails/projects` | Nein |
| Agentenprofile, eigene Agenten und Lauf-Verlauf | `~/.specrails/projects` | Nein |
| Missionen und App-Einstellungen | `~/.specrails` | Nein |

Specrails ändert deine `.gitignore` nicht und lässt keine eigenen Dateien in deinem Repository zurück.

> **Wenn du `~/.specrails/projects` löschst, löschst du deine Specs und Profile.** Git hat keine Kopie davon.

## Ein Backup machen

1. Beende Specrails, damit nichts geschrieben wird.
2. Kopiere den ganzen Ordner `~/.specrails` an einen sicheren Ort. **Einstellungen ▸ Info** zeigt den genauen Speicherort der Datenbank.

Zum Wiederherstellen beende Specrails und lege den Ordner zurück. Behalte die ursprüngliche Kopie, bis du deine Projekte geprüft hast. Lösche den Ordner nicht, um einen Startfehler zu beheben: [Melde das Problem](9-server-recovery-and-problem-reports.md) stattdessen.

## Bevor du ein Projekt entfernst

Ein Projekt aus Specrails zu entfernen löscht nie deinen Code, aber es **löscht die Specs, Profile und den Verlauf des Projekts**. Den Ordner erneut hinzuzufügen bringt sie nicht zurück. Mach vorher ein Backup, wenn du sie vielleicht brauchst.

## Speicherplatz von behaltenen Worktrees zurückholen {#retained-worktrees}

Jeder Rail-Lauf arbeitet in seinem eigenen Git-Worktree, einer getrennten Kopie deines Codes. Ist der Lauf abgeschlossen, entfernt Specrails diese Kopie, wenn nichts verloren ginge. Sonst behält es sie.

**Einstellungen ▸ Speicher ▸ Auf der Festplatte behaltene Run-Worktrees** listet sie für jedes Projekt auf, mit ihrer Größe, wie lange sie ungenutzt sind und warum sie behalten wurden:

1. Wähle die mit **Nichts zu verlieren** markierten aus oder wähle **Alle ohne Verlust auswählen**.
2. Wähle **Entfernen**. Branches bleiben erhalten, es sei denn, du wählst auch **Auch Branches löschen, die nichts Neues enthalten**.

Einen Worktree mit nicht committeten Änderungen oder mit Dateien, die nur dort existieren, kannst du nicht auswählen.

**Außerhalb eines PR aufbewahrte Dateien** am selben Ort listet Dateien, die Specrails nach einem Lauf nicht als seine eigenen bestätigen konnte. Es legt sie beiseite, statt sie zu löschen. Sieh sie dir an und lösche die, die du nicht brauchst.

## Eine Einstellung finden

Drücke **Cmd+K** (**Ctrl+K**) und tippe `/`, um jede Einstellung zu durchsuchen. Das sind die, die keine andere Seite erklärt:

- **Einstellungen ▸ KI-Anbieter ▸ Missions-Agent**: deine eigenen Anweisungen für jede Mission, ob Agenten öffentliche GitHub-Repositorys nutzen dürfen und wohin sie sie klonen.
- **Einstellungen ▸ KI-Anbieter ▸ Fehlgeschlagene Läufe fortsetzen**: ob Specrails nach einem Fehler, den es beheben kann, einmal von selbst einen neuen Versuch macht.
- **Einstellungen ▸ KI-Anbieter ▸ Gemerkte Installationen**: die Tools, die du Läufen auf deinem Computer installieren lässt. Widerrufe eines, um wieder gefragt zu werden.
- **Einstellungen ▸ KI-Anbieter ▸ Konnektoren in Missionen**: welche Konnektoren deiner Anbieter Missionen nutzen dürfen.
- **Einstellungen ▸ Code ▸ Editor**: der Editor, den die Schaltfläche „In … öffnen“ nutzt.
- **Einstellungen ▸ Webhooks**: eine Nachricht an ein Tool wie Slack oder Zapier senden, wenn ein Job abgeschlossen wird oder fehlschlägt oder ein Tageslimit überschritten wird. Füge die Adresse hinzu, wähle die Ereignisse und probiere es mit **Test-Ping senden**. Mit einem Signaturgeheimnis kann der Empfänger prüfen, dass eine Nachricht von dir kommt.
