# Ein Projekt und seine Repositorys hinzufügen

Ein Projekt ist ein Produkt mit einem gemeinsamen Backlog. Es kann ein Repository, mehrere Repositorys oder zusätzliche Ordner enthalten, die nur als Kontext dienen.

## Wählen, wie du anfängst

Wähle in der Seitenleiste **Projekt hinzufügen**. Specrails fragt, wie du beginnen möchtest:

| Auswahl | Wähle sie, wenn |
| --- | --- |
| **Bestehendes Projekt** | der Code schon auf deinem Computer oder auf GitHub liegt |
| **Neues Projekt** | du nur eine Idee hast. Siehe [ein neues Produkt erstellen](8-create-a-new-product.md) |
| **In einer Mission besprechen** | du nicht sicher bist, welche Repositorys du brauchst. Nenne dem Agenten dein Ziel: Er findet passende Repositorys oder legt eines an und richtet das Projekt mit dir ein |

## Ein bestehendes Projekt hinzufügen

1. Wähle unter **Projektpfad** den Ordner mit deinem Code. Um ihn von GitHub zu holen, wähle **Von GitHub klonen** und gib dann das Repository und einen neuen Ordner dafür an. Das Klonen nutzt die Git-Zugangsdaten auf deinem Computer.
2. Gib einen **Anzeigenamen** an, wenn du möchtest. Sonst nimmt Specrails den Ordnernamen.
3. Hat das Produkt mehr als einen Ordner, öffne **Einrichtung mit mehreren Repositorys** und füge die anderen hinzu.
4. Wähle **Projekt hinzufügen**.

Specrails prüft zuerst die nötigen Tools. Fehlt etwas Wesentliches, bleibt die Schaltfläche deaktiviert, und **Mehr Infos** zeigt, wie du es installierst.

Das Projekt erscheint sofort in der Seitenleiste, und Missionen, Intent und Specs funktionieren gleich. Im Hintergrund bereitet Specrails seine eigenen Dateien für das Projekt vor. Schlägt das fehl, steht in der Zeile des Projekts **Workspace-Einrichtung fehlgeschlagen — zum Wiederholen klicken**.

Ein Projekt hinzuzufügen ändert dein Repository nicht. Specrails legt seine Dateien in einem eigenen Ordner ab; siehe [wo deine Daten liegen](../settings/4-where-your-data-lives.md).

## Später ändern

Öffne **Projekteinstellungen ▸ Allgemein ▸ Repositorys und Ordner**, um Ordner hinzuzufügen, zu bearbeiten oder zu lösen und den Integrationsbranch jedes Repositorys zu wählen. Ein Ordner ohne Git ist **Nur Kontext**: Agenten können ihn lesen, aber ein Lauf kann darin keine Änderungen liefern.

## Auswählen, was eine Spec ändern darf

Eine Spec ohne Auswahl ändert das primäre Repository. Wähle jedes Repository aus, das eine Änderung braucht, bevor du sie startest. Siehe [mehrere Repositorys](6-multiple-repositories.md).

## Mehrere Projekte auf einem Repository

Du kannst ein Repository hinzufügen, das schon ein anderes Projekt nutzt. Die Projekte sind unabhängig: Jedes hat eigene Specs, Läufe und Einstellungen. Nur der Code wird geteilt. Wenn du ein Projekt entfernst, bleiben die anderen unberührt.

Weiter: [dich zurechtfinden](5-the-dashboard-tour.md) und [deine erste Mission](../missions/1-first-mission.md).
