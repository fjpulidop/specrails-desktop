# Die Sicherheitsrichtlinie für Agenten

Agenten, die eine Spec bauen, und Agenten in Missionen arbeiten, ohne dich vor jedem Befehl zu fragen. Einige Aktionen sind zu riskant, um sie ihnen zu überlassen; deshalb prüft Specrails jeden Tool-Aufruf eines Claude-Agenten vor der Ausführung gegen eine kurze Sperrliste.

## Was blockiert wird

| Blockiert | Warum |
| --- | --- |
| Force-Push (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Er schreibt gemeinsamen Verlauf um |
| Pushen auf den Integrations-Branch | Arbeit gelangt nur über einen Pull Request dorthin, den ein Mensch mergt |
| Löschen eines entfernten Branchs oder geschützter Branches und von Branches außer dem eigenen der Spec | Branches gehören zu ihrer Spec |
| `git reset --hard` außerhalb des eigenen Branchs der Spec | Es kann die Arbeit anderer zerstören |
| Mergen eines Pull Requests | Du entscheidest, was gemergt wird |
| Rekursives Löschen außerhalb der Arbeitskopie und der temporären Ordner der Spec oder mit einem Ziel, das sich nicht ermitteln lässt | Nur die eigenen Dateien der Spec dürfen gelöscht werden |
| Lesen oder Schreiben von Zugangsdaten wie `~/.ssh`, `~/.aws`, Schlüsselbunden und dem Geheimnisspeicher von Specrails | Agenten brauchen deine Schlüssel nie |
| Ändern der Dateien der Richtlinie selbst | Damit ein Agent sie nicht abschalten kann |

Alles andere läuft wie bisher.

## Prozesse, die weiterlaufen

Startet ein Agent, während er eine Spec baut, aus seiner eigenen Shell etwas, das weiterläuft (den Server deiner App, einen Watcher), abgekoppelt mit `nohup`, `setsid`, `disown` oder einem abschließenden `&`, wird der Aufruf abgelehnt, und der Agent wird aufgefordert, es über Specrails zu starten. Der Prozess erscheint dann in der Mission unter **Prozesse**, mit seinen Logs und der Möglichkeit, ihn zu stoppen: siehe [Hintergrundprozesse](../insights/4-background-processes.md). Parallele Arbeit, auf die derselbe Befehl wartet, und ein Server, den der Befehl selbst startet und wieder stoppt, sind weiterhin erlaubt.

## Was du siehst

Der Agent erhält den Grund und macht ohne diese Aktion weiter oder erklärt, was er braucht. Das Gespräch zeigt eine Zeile **Von der Specrails-Richtlinie blockiert** mit der Regel und dem Grund, und das Protokoll der Agentenaktionen hält jede Ablehnung fest (siehe [Ein Problem mit Belegen diagnostizieren](../settings/3-telemetry-and-diagnostics.md)).

## Wo sie gilt

- Agenten, die eine Spec bauen, jeder in seiner eigenen Arbeitskopie, sowie Missionen.
- Nur Claude-Agenten. Bei anderen Anbietern sieht Specrails den Befehl, während er läuft, und stoppt die Arbeit; Branch und Lieferung macht immer Specrails, nicht der Agent.
- macOS und Linux; unter Windows wird die Richtlinie noch nicht installiert.

Das ist eine Leitplanke, keine Sandbox: Sie stoppt häufige destruktive Befehle, macht einen feindseligen Agenten aber nicht sicher. Schlägt die Prüfung selbst fehl, wird ein Aufruf, der nach einem Eintrag der Liste aussieht, trotzdem blockiert; andere Aufrufe laufen weiter. Lies die [Lieferung](3-verification-review-and-delivery.md) weiterhin, bevor du sie mergst. Die [Regeln eines Rails](2-rules-and-limits.md) setzen noch eigene Grenzen obendrauf.
