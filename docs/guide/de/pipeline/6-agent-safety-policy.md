# Die Sicherheitsrichtlinie für Agenten

Agenten in Rails, Loops, Intent-Sitzungen und Missionen arbeiten, ohne dich vor jedem Befehl zu fragen. Einige Aktionen sind zu riskant, um sie ihnen zu überlassen; deshalb prüft Specrails jeden Tool-Aufruf eines Claude-Agenten vor der Ausführung gegen eine kurze Sperrliste.

## Was blockiert wird

| Blockiert | Warum |
| --- | --- |
| Force-Push (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Er schreibt gemeinsamen Verlauf um |
| Pushen auf den Integrations-Branch | Arbeit gelangt nur über einen Pull Request dorthin, den ein Mensch mergt |
| Löschen eines entfernten Branchs oder geschützter Branches und von Branches außerhalb des Laufs | Branches werden mit der Auslieferung aufgeräumt |
| `git reset --hard` außerhalb des eigenen Branchs des Laufs | Es kann die Arbeit anderer zerstören |
| Mergen eines Pull Requests | Du entscheidest, was gemergt wird |
| Rekursives Löschen außerhalb des Worktrees und der temporären Ordner des Laufs oder mit einem Ziel, das sich nicht ermitteln lässt | Nur die eigenen Dateien des Laufs dürfen gelöscht werden |
| Lesen oder Schreiben von Zugangsdaten wie `~/.ssh`, `~/.aws`, Schlüsselbunden und dem Geheimnisspeicher von Specrails | Agenten brauchen deine Schlüssel nie |
| Ändern der Dateien der Richtlinie selbst | Damit ein Agent sie nicht abschalten kann |

Alles andere läuft wie bisher.

## Was du siehst

Der Agent erhält den Grund und macht ohne diese Aktion weiter oder erklärt, was er braucht. Das Lauf-Log oder die Mission zeigt eine Zeile **Von der Specrails-Richtlinie blockiert** mit der Regel und dem Grund, und das Protokoll der Agentenaktionen hält jede Ablehnung fest.

## Wo sie gilt

- Isolierte Rails, Loops und Intent-Sitzungen, jeweils in ihrem eigenen Worktree, sowie Missionen.
- Nur Claude-Agenten. Bei Codex-Läufen prüft Specrails nach jedem Turn weiterhin den Branch und die Auslieferung.
- macOS und Linux; unter Windows wird die Richtlinie noch nicht installiert.
- Läufe, die direkt in deinem Projektordner statt in einem Worktree arbeiten, sind nicht abgedeckt.

Das ist eine Leitplanke, keine Sandbox: Sie stoppt häufige destruktive Befehle, macht einen feindseligen Agenten aber nicht sicher. Schlägt die Prüfung selbst fehl, wird ein Aufruf, der nach einem Eintrag der Liste aussieht, trotzdem blockiert; andere Aufrufe laufen weiter. Prüfe die [Auslieferung](../missions/3-review-and-delivery.md) weiterhin, bevor du sie annimmst.
