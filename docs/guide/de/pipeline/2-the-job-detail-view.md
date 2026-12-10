# Einen Lauf prüfen, bevor du es noch einmal versuchst

Öffne einen Lauf aus **Jobs**, von einer Rail oder aus einer Mission, um zu sehen, was er gerade tut, was er von dir braucht und warum er angehalten hat.

## Was die Seite zeigt

Die oberste Zeile zeigt Status, Zeit und den aktuellen Schritt. Darunter liegen die Tabs:

- **Fehlerursachen**, wenn der Lauf fehlgeschlagen ist. Hast du ihn gestoppt, steht dort **Fortsetzen**.
- **Ausführungsgraph**: der Weg, den der Lauf genommen hat. Wähle einen Schritt, um seine Versuche zu sehen; **Nur der gegangene Pfad** blendet den Rest aus.
- **Protokolldetails**: jeder Schritt mit seiner Ausgabe. Die Ansichten **Schritte**, **Verlauf** und **Protokoll** zeigen mehr oder weniger davon. Scrolle nach oben, um zu lesen, und nutze **Verfolgung fortsetzen**, um zum Live-Schritt zurückzukehren.

Ein einfacher Job hat statt des Graphen einen einzigen Tab **Protokoll**. Neben den Tabs zeigt **Details** Kosten, Turns und Tokens. Die Kosten sind die echte Zahl des Anbieters und erscheinen deshalb vielleicht erst am Ende.

Die Seite eines beendeten Laufs trennt **Implementierung**, **Validierung**, **Archivierung** und **Auslieferung**. Ein Lauf kann enden, ohne dass seine Spec erfüllt ist. Sieh dir also **Validierung** an und nicht nur, ob der Lauf erfolgreich war.

## Einen Lauf lenken

- **Pausieren** hält nach dem aktuellen Schritt an; **Fortsetzen** macht mit demselben Lauf weiter. Manche Läufe können nicht pausieren.
- **Lauf stoppen** beendet ihn. Die Arbeit bleibt erhalten, und du kannst später weitermachen.
- Nimmt der Lauf Anweisungen an, schreibe eine unter das Protokoll. Der Agent liest sie bei seinem nächsten Turn.

Stellt dir der Lauf eine Frage, erscheint sie über diesem Feld, außerdem in der Liste Offen und in der Mission. Wähle eine Option oder schreibe deine Antwort. Es kann um eine [fehlschlagende Prüfung oder eine Änderung, um die niemand gebeten hat](../missions/3-review-and-delivery.md#run-questions) gehen.

Den Denkaufwand wählst du vor dem Start, auf der Startkarte der Mission oder auf der Rail, wenn Loop und Engine es zulassen.

## Wenn ein Lauf fehlschlägt

**Fehlerursachen** sagt, was passiert ist und wo, zum Beispiel fehlgeschlagene Tests, ein Nutzungslimit, ein fehlendes Tool, ein belegter Port, unfertige Aufgaben oder ein Timeout. Sagen die Aufzeichnungen es nicht, steht dort **Unbekannte Ursache**. Darunter stehen die Wege, die funktionieren können, jeweils mit dem, was sie tun:

| Aktion | Was sie tut |
| --- | --- |
| **Fortsetzen** | Behält die ganze Arbeit und macht beim fehlgeschlagenen Schritt weiter |
| **Weiter zum Review** | Schickt ihn ins Review, mit dem, was übrig ist, als Prüfungen für dich |
| **Spec bearbeiten und neu starten** | Öffnet die Spec; starte sie nach der Änderung erneut |
| **Umgebung reparieren** | Zeigt, was dein Computer braucht, und den Befehl dazu |
| **Neu beginnen** | Läuft von vorn noch einmal, ohne die Arbeit dieses Versuchs. Du findest es im Menü **⋯** |

Ein **belegter Port** ist kein Fehler der Änderung: Beende den anderen Prozess und starte noch einmal.

Unter der Karte liest die **KI-Analyse** das Protokoll und erklärt die Ursache, mit Zitaten der Zeilen, die sie genutzt hat. Unter **Wähle, wie es weitergeht** kann sie Optionen vorschlagen; klicke eine an oder schreibe mit **Andere Anweisung…** deine eigene. Es ist die Meinung einer KI, prüfe also die Zeilen, die sie zitiert.

Stoppt ein Lauf mehrmals auf dieselbe Weise, sagt die Seite das. Wähle dann einen anderen Weg, statt es zu wiederholen.

## Versuche

Jedes Mal, wenn du weitermachst, wird der Lauf zu einem neuen Versuch derselben Arbeit. Die Seite zeigt, welchen du gerade siehst, und lässt dich die anderen öffnen; nur der neueste gilt als offen.

Weiß Specrails, wie sich ein Fehler beheben lässt, macht es einmal von selbst weiter und sagt es dir. Das tut es nie bei Zugangsdaten, Ausgaben- oder Nutzungslimits oder einem Lauf, den du gestoppt hast. Schalte es unter **Einstellungen ▸ KI-Anbieter ▸ Fehlgeschlagene Läufe fortsetzen** aus.

Um einen Teil eines Loops zu wiederholen, wähle im Graphen einen beendeten Versuch und **Ab hier wiederholen**.

## Gespeicherte Läufe

Öffne **Gespeicherte Ausführungen** auf der Seite **Jobs**, um einen Lauf fortzusetzen, nachdem die App geschlossen wurde oder abgestürzt ist. Wurde ein Schritt beim Ändern von Dateien unterbrochen, sieh dir zuerst seine Änderungen an und wähle, welche Schritte du fortsetzt. Abgeschlossene Schritte werden nicht wiederholt.

Läufe werden unbegrenzt aufbewahrt. Um alte zu löschen, öffne **Aufbewahrung des Verlaufs**, lege die Tage fest, speichere und nutze **Bereinigung prüfen**, bevor du **Abgelaufenen Verlauf löschen** wählst. Aktive Läufe und offene Lieferungen werden nie gelöscht. Das Job-Protokoll und die Kosten bleiben immer.

## Vergleichen und melden

In **Jobs** zeigt **2 Jobs vergleichen** zwei Läufe nebeneinander. Um ein Problem zu melden, siehe [Diagnose](../settings/3-pipeline-telemetry-and-diagnostics.md).
