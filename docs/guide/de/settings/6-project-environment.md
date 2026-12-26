# Agenten die Umgebung geben, die sie brauchen {#project-environment}

Manche Projekte brauchen Zugangsdaten oder lokale Dateien, um zu bauen und zu testen, zum Beispiel ein Token für eine private Paket-Registry. Eine Spec wird in einer separaten Arbeitskopie deines Codes gebaut, sag Specrails also, was weitergegeben werden soll. Committe dafür nie Geheimnisse.

Alles auf dieser Seite findest du in den **Projekteinstellungen**.

## Die Variablen benennen

Füge unter **Umgebung ▸ Umgebungsvariablen in Spec-Arbeitskopien** die **Namen** der Variablen hinzu, die die Agenten brauchen, und wähle **Umgebung speichern**. Specrails speichert nur die Namen. Startet ein Agent, liest er jeden Wert von deinem Computer. Eine App, die aus dem Dock oder dem Finder geöffnet wird, sieht die Variablen deiner Shell nicht, deshalb sucht Specrails auch in deiner Login-Shell. Behalte den echten Wert in deinem Shell-Profil.

| Status | Was zu tun ist |
| --- | --- |
| **Geerbt** | Nichts: Die App wurde damit gestartet |
| **Aus Login-Shell** | Nichts: Specrails hat sie aus deiner Login-Shell gelesen |
| **Nicht definiert** | Füge deinem Shell-Profil ein `export` dafür hinzu |
| **Shell-Zeitüberschreitung**, **Shell-Prüfung fehlgeschlagen** | Mach das Profil schneller oder repariere es, oder starte Specrails aus einem Terminal |

Wähle nach dem Reparieren deines Profils **Erneut prüfen**. Werte werden nie angezeigt. Unter Windows nutzt Specrails nur die Umgebung, mit der es gestartet wurde.

## .env-Dateien in Arbeitskopien kopieren

Unter **Umgebung ▸ Umgebungsdateien in Spec-Arbeitskopien** kopiert **Die .env-Dateien dieses Projekts in Spec-Arbeitskopien kopieren** die ignorierten `.env`-Dateien jedes Repositorys in die Arbeitskopie jeder Spec. Agenten dort können sie lesen; sie werden nie committet oder in einem Review gezeigt. Standardmäßig ist es aus.

## Wählen, was Agenten sehen

**Umgebung ▸ Agent-Umgebung** legt fest, welche Variablen die Agenten des Projekts erhalten:

- **Erben (Standard)**: alles, womit Specrails gestartet wurde, plus die Namen, die du hinzugefügt hast.
- **Minimal**: nur das Nötigste, die Anmeldung beim Anbieter und die Namen, die du hinzugefügt hast. Zugangsdaten für Cloud oder Datenbanken etwa werden zurückgehalten.

Eine Änderung gilt für Agenten, die danach starten. Funktioniert ein Tool unter Minimal nicht mehr, füge den Namen seiner Variable hinzu.

## Schwere Arbeit abwechselnd laufen lassen {#work-slots}

Wenn mehrere Agenten gleichzeitig bauen oder ganze Testsuiten ausführen, wird der Rechner für alle langsamer. **Umgebung ▸ Ausführungsslots** lässt diese Arbeit sich abwechseln. Es ist aus, bis du eine Klasse hinzufügst; **Voreinstellung heavy hinzufügen** fügt einen Slot hinzu, den sich alle Projekte auf diesem Rechner teilen.

Liste für jede Klasse die **Befehle** auf, die sie immer belegen (nach Name des Programms), und, wenn du willst, **Befehlszeilen** (`*` passt auf beliebigen Text). Agenten des Projekts führen sie dann als `sr-slot run <class> -- <command>` aus: Das wartet, solange jeder Slot belegt ist, und zeigt den Platz in der Warteschlange. Das Panel **App-Ressourcen** zeigt, wer welchen Slot hält und wer wartet, und kann einen hängenden Slot freigeben.

## Den Branch wählen

**Branch ▸ Integrations-Branch** ist der Ort, an dem der Branch einer Spec beginnt und wohin ihr Pull Request geht. Lass ihn leer, um den Standard-Branch des Repositorys zu nutzen. Bei mehreren Repositorys legst du den jedes einzelnen unter **Allgemein ▸ Repositorys und Ordner** fest.

## Den Agenten anleiten

- **Agent-Anweisungen**: wie der Agent in diesem Projekt denken und arbeiten soll. Sie ersetzen die app-weiten, die unter **Einstellungen ▸ KI-Anbieter ▸ Missions-Agent** stehen. Die eigene `CLAUDE.md` oder `AGENTS.md` des Projekts wird ebenfalls beachtet.
- **Prüfbefehle**: die Prüfungen, die eine Spec verifizieren. Siehe [die Prüfungen und Regeln deines Projekts](7-existing-projects.md).
- **Sub-Agenten**: ob Agenten Helfer starten dürfen, die parallel arbeiten. Jeder verbraucht eigene Tokens.
- **Ausgabenlimits**: die täglichen, wöchentlichen und monatlichen Limits des Projekts. Siehe [Ausgabenlimits](../insights/1-spend-and-limits.md#daily-budget).
- **Regeln ▸ Regeln eines Rails**: die Regeln, mit denen jede neue Spec des Projekts beginnt. Siehe [Regeln und Limits](../building/2-rules-and-limits.md).
