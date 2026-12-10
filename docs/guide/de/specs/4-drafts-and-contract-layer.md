# Entwürfe, Verträge und eingefrorener Umfang

Ein Entwurf ist eine Spec, an der du noch arbeitest. Sobald du eine Spec startest, behält der Lauf seine eigene Kopie, sodass eine spätere Bearbeitung der Spec bereits laufende Arbeit nicht ändert.

## Entwürfe

Wähle in einem [Explore](3-add-spec-explore-mode.md)-Gespräch **Als Entwurf speichern**, um es für später zu behalten. Der Entwurf erscheint auf dem Board mit einem Label **Entwurf** und hat vielleicht noch keine Priorität. **Weiter bearbeiten** öffnet das Gespräch dort wieder, wo du aufgehört hast. Entwürfe werden nie automatisch gelöscht.

## Der Contract Layer

Der Contract Layer ist eine optionale Ergänzung, die eine Spec für die Agenten präziser macht. Er hat fünf Abschnitte:

- **Namensvertrag**: die genauen Namen, die zu verwenden sind.
- **Datenformen**: wie die Daten aussehen.
- **Zustandsautomat**: die Zustände, die das Feature durchläuft.
- **Invarianten**: was immer gelten muss.
- **Liste der berührten Dateien**: die Dateien, die es ändern soll.

Er hilft am meisten, wenn die Änderung eng zu bestehendem Code passen muss. Eine kleine, unabhängige Änderung braucht ihn nicht.

Um ihn hinzuzufügen, schalte beim Erstellen der Spec in der **Feinabstimmung** **Mit Contract Layer anreichern** ein oder wähle **Max** oder **Desktop** im [Kontext-Regler](3-add-spec-explore-mode.md#context-scope). Schlägt es fehl, bietet eine Meldung **Erneut versuchen** an. In der Spec zeigt ein Block **Contract Layer**, wie viele der fünf Abschnitte Inhalt haben.

Betrachte die Liste der Dateien als Vorschlag, nicht als Tatsache.

## Eine Spec ändern, die schon läuft

Die Spec zu bearbeiten ändert künftige Läufe, nicht den, der gerade läuft. Um bereits erledigte Arbeit zu korrigieren, nutze **Änderungen erbitten** an ihrer [Lieferung](../missions/3-review-and-delivery.md) oder [füge der Spec ein Addendum hinzu](1-specs-and-the-backlog.md). Für ein anderes Ziel aktualisiere die Spec und starte sie noch einmal.
