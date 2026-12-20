# Ein Problem mit Belegen diagnostizieren {#telemetry}

Ein nützlicher Problembericht nennt die Version der Anwendung, den betroffenen Vorgang und den sichtbaren Fehler, ohne Projektdaten preiszugeben, die nichts damit zu tun haben.

## Den relevanten Zustand festhalten

Notiere dein Betriebssystem, die Specrails-Version, den KI-Anbieter, die Mission oder Spec, den Schritt, der fehlschlug, und den genauen Fehler. Wirkt die App leer, sieh zuerst in die Statusleiste: Vielleicht hat sie nur ihren lokalen Server verloren, und deine Daten sind noch da.

Notiere bei einer Spec ihre Nummer, ihren Zustand und was ihr Panel unter **Letzte Verifizierung** und **Was die Aufsicht getan hat** sagt. Behalte ihre Arbeitskopie und ihren Branch, bis der Fehler verstanden ist. Sag bei Browserproblemen, ob du die native App oder die Browserversion genutzt hast.

## Einen Problembericht speichern

**Problem melden** speichert ein ZIP auf deinem Computer; nichts wird hochgeladen. Öffne es über **Einstellungen ▸ Info**, über das Banner nach einem Serverstopp oder indem du in der Befehlspalette *Problem melden* tippst. Vor dem Speichern listet das Fenster jede Datei auf und zeigt ihren Inhalt. Siehe [wenn der lokale Server stoppt](9-server-recovery-and-problem-reports.md#report-a-problem).

## Protokoll der Agentenaktionen

**Projekteinstellungen ▸ Agenten-Audit ▸ Protokoll der Agentenaktionen** führt ein Protokoll darüber, was Agenten in diesem Projekt gelesen, geschrieben, ausgeführt, über MCP aufgerufen oder abgerufen haben, einschließlich jeder Aktion, die die [Sicherheitsrichtlinie für Agenten](../building/6-agent-safety-policy.md) blockiert hat. Wähle, wie viele Tage es aufbewahrt wird. Dateiinhalte und Werte von Umgebungsvariablen werden nie gespeichert. Nichts wird irgendwohin gesendet.

## Einen begrenzten Bericht teilen

Entferne Zugangsdaten, Sitzungstokens und fremden Quellcode aus Logs oder Screenshots. Schicke die Schritte, mit denen sich das Problem nachstellen lässt, und was du erwartet hast, über den [Issue-Tracker](https://github.com/fjpulidop/specrails-desktop/issues) des Projekts.
