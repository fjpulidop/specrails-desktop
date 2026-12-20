# Ein Projekt, mehrere Repositorys

Nutze eine einzige Spec, wenn eine Änderung über Repository-Grenzen geht, etwa ein API-Endpunkt und der Client, der ihn nutzt.

## Die Grenzen festlegen

Füge die Repositorys demselben Projekt unter **Projekteinstellungen ▸ Allgemein ▸ Repositorys und Ordner** hinzu, benenne sie und wähle für jedes seinen Integrations-Branch, zum Beispiel `staging`. Die Branches einer Spec starten von dort, und ihre Pull Requests gehen dorthin.

## Sagen, wohin die Änderung geht

In einem Projekt mit mehreren Repositorys sagt ein Intent, welche davon er ändert, und der Agent kann ein weiteres hinzufügen, wenn er eines braucht. Prüfe sie, bevor du die Spec speicherst. Derselbe Pfad in zwei Repositorys ist nicht dieselbe Datei.

## Bauen und liefern

Wenn die Spec gebaut wird, bekommt jedes Repository seine eigene Arbeitskopie, alle mit demselben Branch-Namen. Die Verifizierung führt die eigenen Checks jedes Repositorys aus. Die Lieferung öffnet einen Pull Request pro Repository. Siehe [Arbeitskopien und Ports](../building/5-checkouts-and-ports.md).

Git kann getrennte Repositorys nicht zu einer atomaren Änderung machen. Merge die Pull Requests in der Reihenfolge, in der sie voneinander abhängen, und geh nicht davon aus, dass ein grünes Repository bedeutet, dass die ganze Änderung drin ist.

Ein Repository vom Projekt zu lösen löscht nie seine lokalen Dateien.
