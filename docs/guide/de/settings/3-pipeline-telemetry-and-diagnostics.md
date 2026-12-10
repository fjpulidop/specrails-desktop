# Ein Problem mit Belegen diagnostizieren {#telemetry}

Ein brauchbarer Problembericht nennt die Version der Anwendung, den betroffenen Vorgang und den beobachtbaren Fehler, ohne unbeteiligte Projektdaten preiszugeben.

## Den relevanten Zustand festhalten

Notiere dein Betriebssystem, die Specrails-Version, den KI-Anbieter, den Lauf oder die Mission, den Schritt, der fehlgeschlagen ist, und die genaue Fehlermeldung. Sieht die App leer aus, wirf zuerst einen Blick auf die Statusleiste: Vielleicht hat sie nur ihren lokalen Server verloren, und deine Daten sind noch da.

Bei Problemen mit Lieferungen nenne Repository, Branch und Aktion. Behalte lokale Änderungen und Worktrees, bis der Fehler verstanden ist. Bei Browserproblemen sag, ob du die native App oder die Browserversion genutzt hast.

## Einen Problembericht speichern

**Problem melden** speichert eine ZIP-Datei auf deinem Computer; nichts wird hochgeladen. Öffne es unter **Einstellungen ▸ Info**, über das Banner nach einem Serverstopp oder indem du *Problem melden* in der Befehlspalette tippst. Vor dem Speichern listet das Fenster jede Datei und zeigt ihren Inhalt: Versionen und Betriebssystem, App-Einstellungen ohne Geheimnisse, Server-Logs, unerwartete Stopps und Momente, in denen die App nicht reagiert hat. Tokens, Schlüssel, Passwörter und Zugangsdaten in URLs werden geschwärzt, und dein Home-Ordner erscheint als `~`, aber lies die Dateien, bevor du sie teilst: Ein Projekt- oder Dateiname kann trotzdem auftauchen.

## Wenn der lokale Server stoppt

Specrails startet ihn von selbst neu und sagt dir, warum er gestoppt hat. Siehe [wenn der lokale Server stoppt](9-server-recovery-and-problem-reports.md).

## Einen begrenzten Bericht teilen

Entferne Zugangsdaten, Sitzungstokens und unbeteiligten Quellcode aus Logs oder Screenshots. Sende die Schritte, die das Problem reproduzieren, und was du erwartet hast, über den [Issue-Tracker](https://github.com/fjpulidop/specrails-desktop/issues) des Projekts.

## Pipeline-Telemetrie

Die Pipeline-Telemetrie zeichnet Traces, Metriken und Logs von Jobs in der Pipeline-Warteschlange lokal auf, im Standardformat OpenTelemetry. Für Projekte ohne gespeicherte Wahl ist sie standardmäßig an; schalte sie unter **Projekteinstellungen ▸ Telemetrie ▸ Pipeline-Telemetrie** aus. Hat ein Job Telemetrie, lädt die Schaltfläche **Diagnose exportieren** auf der Seite des Jobs eine ZIP-Datei mit den Metadaten, Signalen und dem Log des Jobs sowie einer lesbaren Zusammenfassung herunter. Loop-Läufe und Missionen werden nicht aufgezeichnet. Nichts wird irgendwohin gesendet.

Derselbe Abschnitt hat das **Protokoll der Agentenaktionen**: ein Log darüber, was Agenten in diesem Projekt gelesen, geschrieben und ausgeführt haben. Wähle, wie viele Tage es aufbewahrt wird; du kannst es aus einem Job oder aus dem Review exportieren. Dateiinhalte und Umgebungswerte werden nie gespeichert.

## Nachweis des Abschlusses

Jeder Loop-Lauf behält sein eigenes Ergebnis, mit oder ohne Telemetrie. Es zeigt getrennt, ob der Lauf beendet wurde, ob die Arbeit angenommen wurde und was geliefert wurde. Siehe, wie du [das Umsetzungsergebnis liest](../pipeline/2-the-job-detail-view.md).
