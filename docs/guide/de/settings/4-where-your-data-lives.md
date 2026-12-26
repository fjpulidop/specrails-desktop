# Wissen, was du sichern musst

Dein Code und die eigenen Aufzeichnungen von Specrails liegen an verschiedenen Orten. Git schützt deinen Code. Deine Specs schützt es nicht, sichere also beides.

## Wo alles liegt

| Was | Wo | In Git? |
| --- | --- | --- |
| Dein Code | Die Ordner, die du hinzugefügt hast | Ja |
| Die Arbeit an einer Spec | Ihr Branch und, solange sie gebaut wird, ihre Arbeitskopie | Ja, sobald sie geliefert ist |
| Deine Specs: jede mit ihren Kriterien, Entscheidungen, Nachweisen und Reviews | `~/.specrails/projects/<project>/specs` | Nein |
| Missionen und App-Einstellungen | `~/.specrails` | Nein |
| Eine Kopie der Projekte in einem [Cloud-Profil](../cloud/1-profiles.md) | Specrails Cloud, verschlüsselt | Nein |

Specrails ändert deine `.gitignore` nicht und hinterlässt keine eigenen Dateien in deinem Repository.

> **Wenn du `~/.specrails/projects` löschst, löschst du deine Specs.** Git hat keine Kopie davon.

## Eine Sicherung anlegen

1. Beende Specrails, damit nichts geschrieben wird.
2. Kopiere den ganzen Ordner `~/.specrails` an einen sicheren Ort. **Einstellungen ▸ Info** zeigt den genauen Ort der Datenbank.

Hast du [Cloud-Profile](../cloud/1-profiles.md), enthält diese Kopie auch deren Schlüssel: Bewahre sie dort auf, wo sie sonst niemand lesen kann.

Zum Wiederherstellen beende Specrails und lege den Ordner zurück. Behalte die ursprüngliche Kopie, bis du deine Projekte geprüft hast. Lösche den Ordner nicht, um einen Startfehler zu beheben: [Melde stattdessen das Problem](9-server-recovery-and-problem-reports.md).

Ein [Cloud-Profil](../cloud/1-profiles.md) ist keine Sicherung: Was du auf einem Computer löschst, wird auf allen gelöscht.

## Bevor du ein Projekt entfernst

Ein Projekt aus Specrails zu entfernen löscht nie deinen Code, aber es **löscht die Specs und den Verlauf des Projekts**. Den Ordner erneut hinzuzufügen bringt sie nicht zurück. Lege zuerst eine Sicherung an, wenn du sie vielleicht brauchst.

Ist das Projekt in einem Cloud-Profil, behält die Cloud seine Specs und Missionen: Du kannst [es hier wieder öffnen](../cloud/2-several-computers.md#open-projects).

## Speicherplatz

Die Arbeitskopien einer Spec werden einen Tag nach dem Schließen oder Verwerfen von selbst von der Festplatte entfernt, ohne dass etwas verloren geht. Siehe [Arbeitskopien und Ports](../building/5-checkouts-and-ports.md).

## Eine Einstellung finden

Drücke **Cmd+K** (**Ctrl+K**) und tippe `/`, um jede Einstellung zu durchsuchen. Diese erklärt keine andere Seite:

- **Einstellungen ▸ KI-Anbieter ▸ Missions-Agent**: deine eigenen Anweisungen für jede Mission, ob Agenten öffentliche GitHub-Repositorys nutzen dürfen und wohin sie sie klonen.
- **Einstellungen ▸ KI-Anbieter ▸ Konnektoren in Missionen**: welche Konnektoren deiner Anbieter Missionen nutzen dürfen.
- **Einstellungen ▸ Webhooks**: andere Tools benachrichtigen, wenn sich eine Spec bewegt. Siehe [Webhooks](../integrations/6-webhooks.md).
