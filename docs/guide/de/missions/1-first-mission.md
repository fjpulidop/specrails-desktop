# Deine erste Mission

Eine Mission ist ein Gespräch mit einem Agenten über dein Projekt. Sag, was du erreichen willst; der Agent sieht sich das Projekt an, klärt mit dir, was gebaut werden soll, und sorgt dafür, dass es gebaut wird.

## Dem Agenten einen brauchbaren Auftrag geben

Wähle zuerst das Projekt und beschreibe dann das Ergebnis. Zum Beispiel: „Füge die Passwort-Wiederherstellung hinzu. Sieh dir die API und das Frontend an und klär mit mir, was als fertig gilt, bevor du etwas baust.“ Nenne Grenzen, bestehendes Verhalten und woran du das Ergebnis messen wirst.

Der Agent fragt zuerst nach den Nutzern, den Grenzen und danach, woran du erkennst, dass es funktioniert. Dann zeigt er dir eine [Intent](6-intent-mode.md)-Karte zur Zustimmung. Der Chip **Mit einem Problem beginnen** auf der Startseite der Mission startet dieses Interview.

Im Nachrichtenfeld:

- **@** verweist auf ein Projekt, eine Spec oder eine Mission. Hat dein Projekt mehrere Repositorys, achte auf den Repository-Namen, wenn Dateien gleich heißen.
- **#** verweist auf einen Job, einen Lauf oder eine ID, auch auf Specs.
- **/** zeigt die Aktionen für die Stelle, an der du bist.
- **+** hängt Dateien oder eine Browser-Aufnahme an. Hänge nie Passwörter oder Schlüssel an.

## Wählen, was der Agent darf {#permission-levels}

Das Nachrichtenfeld zeigt die Berechtigungsstufe der Mission. **Neue Missionen starten bei Autonom**, der höchsten Stufe, bis du eine andere wählst.

| Stufe | Was der Agent allein tun kann |
| --- | --- |
| **Beobachten** | Nur lesen. Nichts ändert sich |
| **Bearbeiten** | Auch Dinge anlegen und bearbeiten, die du rückgängig machen kannst, etwa Specs |
| **Ausführen** | Auch KI-Arbeit starten, die Geld kostet |
| **Autonom** | Auch Dinge löschen und Prozesse stoppen, was du nicht rückgängig machen kannst |

Klicke die Stufe an oder drücke im Nachrichtenfeld **Shift+Tab**, um zur nächsten zu wechseln. Das Hochstufen auf Autonom verlangt eine Bestätigung mit **Zu Autonom wechseln**; drücke noch einmal **Shift+Tab**, um stattdessen zu **Beobachten** zurückzukehren. Du kannst sie jederzeit ändern, und die Stufe, die du wählst, wird zur Startstufe deiner nächsten Missionen.

Braucht der Agent mehr, als die Stufe erlaubt, bittet er dich, sie anzuheben. Egal welche Stufe: Der Agent schreibt Code nur in einer [Intent-Sitzung](6-intent-mode.md) oder auf einer Rail, nie direkt in deinem Projektordner.

## Vom Gespräch zur Arbeit

Ist der Intent abgestimmt, wähle, wie es weitergeht:

- **Erkunden** baut ihn gemeinsam mit dem Agenten in einer isolierten Intent-Sitzung.
- **Delegieren** lässt den Agenten die Spec zum Prüfen schreiben, und eine Rail baut sie. Der Agent übergibt dir eine Startkarte mit Rail, Engine, Modell und Loop schon ausgefüllt; passe sie an und drücke **Starten**.

Folge den Schritten über dem Nachrichtenfeld. Ist die Arbeit fertig, erscheint eine Lieferungskarte. Dass der Agent „fertig“ sagt, ist nicht das Ende: Sieh dir an, was geprüft wurde, und entscheide.

Solange der Agent arbeitet, wird eine gesendete Nachricht für den nächsten Turn eingereiht. Um den Agenten jetzt zu korrigieren, nutze **Steuern** an der wartenden Nachricht. **Stopp** beendet den Turn.

Weiter: [einen laufenden Agenten lenken](2-steering-and-receipts.md), dann [die Lieferung prüfen](3-review-and-delivery.md).
