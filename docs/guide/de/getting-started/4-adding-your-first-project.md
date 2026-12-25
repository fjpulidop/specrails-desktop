# Ein Projekt und seine Repositorys hinzufügen

Ein Projekt ist ein Produkt mit einer gemeinsamen Menge von Specs. Es kann ein Repository enthalten, mehrere Repositorys oder zusätzliche Ordner, die nur als Kontext dienen.

## Wählen, wie du anfängst

Wähle **Projekt hinzufügen** in der Seitenleiste. Specrails fragt, wie du beginnen willst:

| Auswahl | Nutze sie, wenn |
| --- | --- |
| **Bestehendes Projekt** | Der Code schon auf deinem Computer oder auf GitHub liegt |
| **Neues Projekt** | Du nur eine Idee hast |
| **In einer Mission besprechen** | Du nicht sicher bist, welche Repositorys du brauchst. Sag dem Agenten dein Ziel: Er findet die passenden Repositorys oder legt eines an und richtet das Projekt mit dir ein |

Ein Projekt, das schon in einem Cloud-Profil ist, fügst du nicht noch einmal hinzu: [Öffne es aus seinem Profil](../cloud/2-several-computers.md#open-projects), und seine Specs und Missionen kommen mit.

## Ein bestehendes Projekt hinzufügen

1. Wähle unter **Projektpfad** den Ordner mit deinem Code. Um ihn von GitHub zu holen, wähle **Von GitHub klonen** und gib dann das Repository und einen neuen Ordner dafür an. Das Klonen nutzt die Git-Zugangsdaten auf deinem Computer.
2. Gib ihm einen **Anzeigenamen**, wenn du willst. Sonst nimmt Specrails den Ordnernamen.
3. Hat das Produkt mehr als einen Ordner, öffne **Einrichtung mit mehreren Repositorys** und füge die anderen hinzu.
4. Wähle **Projekt hinzufügen**.

Specrails prüft zuerst die nötigen Werkzeuge. Fehlt etwas Wesentliches, bleibt die Schaltfläche aus, und **Mehr Infos** zeigt, wie du es installierst.

Das Projekt erscheint sofort in der Seitenleiste, und Missionen funktionieren gleich. Schlägt die Vorbereitung des Projekts fehl, steht in seiner Zeile **Workspace setup failed — click to retry**.

Ein Projekt hinzuzufügen ändert dein Repository nicht. Specrails hält seine eigenen Dateien außerhalb davon; siehe [wo deine Daten liegen](../settings/4-where-your-data-lives.md).

## Ein neues Projekt anfangen

Wähle **Neues Projekt**, gib ihm einen **Namen**, wähle **Wo es angelegt wird** und schreib, wenn du willst, **Was willst du bauen?**. **Projekt anlegen** erstellt ein leeres Git-Repository, fügt es als Projekt hinzu und öffnet darin eine Mission mit deiner Idee als erster Nachricht. Von dort legst du mit dem Agenten fest, was gebaut werden soll. Plant der Agent mehrere Schritte, kann der Plan zu einer [Kette](../building/4-chains.md) von Specs werden.

## Später ändern

Öffne **Projekteinstellungen ▸ Allgemein ▸ Repositorys und Ordner**, um Ordner hinzuzufügen, zu bearbeiten oder zu lösen und für jedes Repository den Integrations-Branch zu wählen. Ein Ordner ohne Git ist **Nur Kontext**: Agenten können ihn lesen, aber keine Spec kann ihn ändern.

## Mehrere Projekte auf einem Repository

Du kannst ein Repository hinzufügen, das schon ein anderes Projekt nutzt. Die Projekte sind unabhängig: Jedes hat eigene Specs, Missionen und Einstellungen. Nur der Code wird geteilt. Entfernst du ein Projekt, bleiben die anderen unberührt.

Weiter: [dich zurechtfinden](5-the-dashboard-tour.md) und [deine erste Mission](../missions/1-first-mission.md).
