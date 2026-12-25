# Jira mit dem Projekt verbunden halten

Die Jira-Integration verknüpft die Specs eines Projekts mit den Tickets eines Jira-Projekts. Jedes Ticket folgt seiner Spec, während sie gebaut wird. Ein Projekt mit mehreren Repositorys hat trotzdem nur eine Jira-Verbindung.

## Die Zuordnung einrichten

Öffne **Plugins**, wähle **Installieren** auf der Jira-Karte (**Verwalten**, wenn ein anderes Projekt es schon nutzt) und wähle das Projekt. Der Assistent hat vier Schritte: dein Konto verbinden (die Jira-URL plus eine Konto-E-Mail und ein API-Token für Jira Cloud oder ein persönliches Zugriffstoken für Jira Data Center), das Jira-Projekt wählen, Status zuordnen (optional; sonst werden sie nach Kategorie abgeglichen) und **Verbinden**. Das Token wird verschlüsselt auf deinem Computer gespeichert.

Ein Projekt synchronisiert mit einem Jira-Projekt; verschiedene Projekte können verschiedene nutzen. Tickets aus Jira erscheinen auf dem Board mit ihrem Schlüssel und **In Jira öffnen**.

## Das Ticket folgt der Spec

| Die Spec | Ihr Jira-Ticket |
| --- | --- |
| Ein Intent wird als Spec gespeichert | Ein neues Ticket wird erstellt |
| Wird gebaut, live oder allein | Wechselt zu „In Arbeit“ |
| Wird geliefert | Wechselt zu deinem Review-Status, mit einem Kommentar, der auf den Pull Request verweist |
| Wird geschlossen | Wechselt zu „Erledigt“, mit dem Pull Request |
| Wird verworfen | Wechselt zu dem Status, der unter **Beim Verwerfen Ticket verschieben nach** eingestellt ist, oder zurück ins Backlog |
| Wird erneut gespeichert (wiederhergestellt oder ihre Lieferung zurückgenommen) | Wechselt zurück ins Backlog |

Ein Intent, der noch festgelegt wird, geht nie an Jira, und eine gestoppte Spec bleibt „In Arbeit“. Specrails fragt Jira außerdem regelmäßig nach Änderungen, die auf dem Board gemacht wurden, sodass sie innerhalb des Abfrageintervalls erscheinen und nicht sofort.

Um die Verbindung zu verwalten, öffne **Plugins**, wähle **Verwalten** auf der Jira-Karte und wähle das Projekt. Dort findest du **Jetzt synchronisieren**, den Schalter **Synchronisierung aktiviert**, die Liste **Ausstehende Jira-Updates** mit **Erneut versuchen** und **Trennen**. Trennen stoppt die Synchronisierung und behält die Specs auf deinem Board.

## Wenn ein Update fehlschlägt

Specrails versucht jedes Update erneut, und eines, das immer wieder fehlschlägt, erscheint in deiner [Liste „Offen“](../getting-started/7-the-inbox.md) als **Jira-Sync fehlgeschlagen**, statt verloren zu gehen. Prüfe, ob Jira diesen Statuswechsel erlaubt, und drücke dann **Erneut versuchen**. Bleiben Updates unter **Ausstehende Jira-Updates** stehen, ist vielleicht dein Token abgelaufen: Drücke **Trennen** und verbinde das Projekt mit einem neuen Token noch einmal.
