# Läufen die Umgebung geben, die sie brauchen {#project-environment}

Manche Projekte brauchen zum Bauen und Testen Zugangsdaten oder lokale Dateien, zum Beispiel ein Token für eine private Paket-Registry. Läufe arbeiten in getrennten Kopien deines Codes, sag Specrails also, was weitergegeben werden soll. Committe dafür nie Geheimnisse.

Alles auf dieser Seite findest du unter **Projekteinstellungen**.

## Die Variablen benennen

Füge unter **Umgebung ▸ Worktree-Umgebung** die **Namen** der Variablen hinzu, die deine Läufe brauchen, und wähle **Umgebung speichern**. Specrails speichert nur die Namen. Startet ein Lauf, liest es jeden Wert von deinem Computer. Eine App, die aus dem Dock oder dem Finder geöffnet wurde, sieht die Variablen deiner Shell nicht, deshalb schaut Specrails auch in deiner Login-Shell nach. Halte den echten Wert in deinem Shell-Profil.

| Status | Was zu tun ist |
| --- | --- |
| **Geerbt** | Nichts: Die App wurde damit gestartet |
| **Aus Login-Shell** | Nichts: Specrails hat sie aus deiner Login-Shell gelesen |
| **Nicht definiert** | Füge deinem Shell-Profil ein `export` dafür hinzu |
| **Shell-Zeitüberschreitung**, **Shell-Prüfung fehlgeschlagen** | Mach das Profil schneller oder repariere es, oder starte Specrails aus einem Terminal |

Wähle nach der Reparatur deines Profils **Erneut prüfen**. Ein Lauf mit einem fehlenden Namen startet trotzdem, und sein Log sagt, welcher fehlt. Werte werden nie angezeigt. Unter Windows nutzt Specrails nur die Umgebung, mit der es gestartet wurde.

## .env-Dateien in Läufe kopieren

Unter **Umgebung ▸ Umgebungsdateien in Läufen** kopiert **.env-Dateien dieses Projekts in Läufe kopieren** die ignorierten `.env`-Dateien jedes Repositorys in jeden Lauf. Agenten in diesen Läufen können sie lesen; sie werden nie committet oder in Reviews gezeigt. Standardmäßig ist es aus.

## Wählen, was Agenten sehen können

**Umgebung ▸ Agentenumgebung** legt fest, welche Variablen die Agenten des Projekts erhalten:

- **Erben (Standard)**: alles, womit Specrails gestartet wurde, plus die Namen, die du hinzugefügt hast.
- **Minimal**: nur das Nötigste, die Anmeldung des Anbieters und die Namen, die du hinzugefügt hast. Cloud- oder Datenbank-Zugangsdaten zum Beispiel werden zurückgehalten.

Eine Änderung gilt für Agenten, die danach gestartet werden. Funktioniert ein Tool im Modus Minimal nicht mehr, füge den Namen seiner Variablen hinzu.

## Schwere Arbeit abwechselnd laufen lassen {#work-slots}

Wenn mehrere Agenten gleichzeitig bauen oder komplette Testsuiten starten, wird der Rechner für alle langsam. **Umgebung ▸ Ausführungsslots** lässt diese Arbeit abwechselnd laufen. Aus, bis du eine Klasse hinzufügst; **Voreinstellung heavy hinzufügen** fügt einen Slot hinzu, den alle Projekte auf diesem Rechner teilen.

Nenne für jede Klasse die **Befehle**, die sie immer belegen (nach Name der ausführbaren Datei), und bei Bedarf **Befehlszeilen** (`*` steht für beliebigen Text). Agenten, Rails und Loops des Projekts starten sie dann mit `sr-slot run <Klasse> -- <Befehl>`: es wartet, solange alle Slots belegt sind, und zeigt seinen Platz in der Warteschlange. Das Feld **App-Ressourcen** zeigt, wer welchen Slot hält und wer wartet, und kann einen festhängenden Slot freigeben. Dafür braucht es einen Core, der Slots unterstützt; bis dahin ändert sich nichts.

## Gradle-Properties für Android

Testest du eine Android-App auf einem Gerät, gibt **Umgebung ▸ Gradle-Properties für Test in Mobile Device** eine Properties-Datei an den Build weiter:

- **Automatisch (Standard)** nutzt `properties/<flavor>.properties`, wenn das Projekt eine hat.
- **Eine Datei** nutzt immer die Datei, die du wählst.
- **Keine** gibt nichts weiter.

## Den Branch wählen

**Branch ▸ Integrationszweig** ist der Ort, von dem Rails starten und an den ihre Pull Requests gehen. Lass ihn leer, um den Standardbranch des Repositorys zu nutzen. Bei mehreren Repositorys lege den jedes einzelnen unter **Allgemein ▸ Repositorys und Ordner** fest.

## Die Prüfungen festlegen

**Verifikationsbefehle** listet die Befehle, die nach dem Ende des Agenten bestehen müssen, zum Beispiel deine Tests; was fehlschlägt, geht an den Agenten zurück. **Projektprüfungen erkennen** füllt sie aus. Bei leerer Liste schlägt der Architekt bei jedem Lauf Prüfungen vor. Siehe auch [Projektregeln](7-existing-projects.md).

## Den Agenten anleiten

- **Agent-Anweisungen**: wie der Agent in diesem Projekt denken und arbeiten soll. Sie ersetzen die globalen, die du unter **Einstellungen ▸ KI-Anbieter ▸ Missions-Agent** schreibst.
- **Allgemein ▸ Rail-Pre-Prompt**: zusätzliche Anweisungen nur für Implement-Läufe.
- **Sub-Agenten**: ob Missionen Helfer starten dürfen, die parallel arbeiten. Jeder braucht seine eigenen Tokens.
- **Budget ▸ Review-Limit**: wie viele Lieferungen auf dein Review warten dürfen, bevor neue Läufe abgelehnt werden.
