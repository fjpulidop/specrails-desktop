# Jira mit dem Projekt verbunden halten

Die Jira-Integration verknüpft die Specs eines Projekts mit den Vorgängen eines Jira-Projekts und hält ihre Status synchron, während Arbeit läuft. Ein Projekt mit mehreren Repositorys hat trotzdem nur eine Jira-Verbindung.

## Die Zuordnung einrichten

Öffne **Plugins**, wähle auf der Jira-Karte **Installieren** (**Verwalten**, wenn ein anderes Projekt es schon nutzt) und wähle das Projekt. Der Assistent hat vier Schritte: dein Konto verbinden (die Jira-URL plus E-Mail-Adresse des Kontos und API-Token für Jira Cloud oder ein persönliches Zugriffstoken für Jira Data Center), das Jira-Projekt wählen, Status zuordnen (optional; sonst werden sie nach Kategorie abgeglichen) und **Verbinden**. Das Token wird verschlüsselt auf deinem Computer gespeichert.

Prüfe die importierten Specs, bevor du Arbeit startest. Kopiere ein Jira-Ticket nicht nur, um ein anderes Repository zu ändern: Eine Spec kann mehrere ansprechen. Ein Projekt synchronisiert mit einem Jira-Projekt; verschiedene Projekte können verschiedene nutzen.

## Der Synchronisierung folgen

Wenn du eine Rail startest, wechselt der verknüpfte Vorgang auf „in Arbeit“. Ein erfolgreicher Lauf setzt ihn auf deinen Review-Status, und auf „erledigt“ kommt er erst, wenn der Pull Request der Lieferung gemergt ist oder du das lokale Ergebnis annimmst; ein fehlgeschlagener Lauf geht mit einem Kommentar zu „To do“ zurück, der Ergebnis, Run-ID, Kosten und Dauer enthält. Specrails fragt Jira regelmäßig nach Änderungen ab, die auf dem Board gemacht wurden, sie erscheinen also innerhalb des Abfrageintervalls und nicht sofort. Eine Spec, die in einem [Intent](../missions/6-intent-mode.md) entsteht, erreicht Jira erst, wenn ihre Lieferung im Review ankommt.

Specs, die aus Jira stammen, zeigen ihren Schlüssel auf der Karte, mit **In Jira öffnen**. Um die Verbindung zu verwalten, öffne **Plugins**, wähle auf der Jira-Karte **Verwalten** und wähle das Projekt. Dort findest du **Jetzt synchronisieren**, den Schalter **Synchronisierung aktiviert**, die Liste **Ausstehende Jira-Updates** mit **Erneut versuchen** und **Trennen**. Beim Trennen endet die Synchronisierung, und die Specs bleiben auf deinem Board.

Eine Spec zu verwerfen löscht sie normalerweise. Um stattdessen ihr Jira-Ticket in einen Status zu verschieben, wähle unter **Beim Verwerfen Ticket verschieben nach** einen aus.

## Wenn ein Update fehlschlägt

Ein abgeschlossener Lauf beweist nicht, dass Jira die Änderung angenommen hat. Specrails wiederholt jedes Update, und eines, das immer wieder fehlschlägt, erscheint in deiner Liste Offen, statt verloren zu gehen. Prüfe, ob Jira diesen Statuswechsel erlaubt, und drücke dann **Erneut versuchen**. Steht dort **Jira getrennt**, ist dein Token abgelaufen: Drücke **Erneut verbinden**.
