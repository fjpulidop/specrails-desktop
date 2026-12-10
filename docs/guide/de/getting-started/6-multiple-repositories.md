# Ein Projekt, mehrere Repositorys

Nutze eine gemeinsame Spec, wenn ein Feature Repository-Grenzen überschreitet, etwa ein API-Endpunkt und der Client, der ihn verwendet.

## Die Grenzen festlegen

Füge die Repositorys unter **Projekteinstellungen ▸ Allgemein ▸ Repositorys und Ordner** zum selben Projekt hinzu, benenne sie und wähle für jedes den Integrationsbranch, zum Beispiel `staging`. Neue Rails und Missionen zweigen von ihm ab, und **Lokal integrieren** führt in ihn zusammen. Soll das Ergebnis auch veröffentlicht werden, bearbeite ein Repository und aktiviere **Nach lokaler Integration pushen**. Wähle in der Spec unter **Repositorys für diese Spec** die betroffenen Repositorys aus. Eine Spec ohne Auswahl nutzt das primäre Repository. Ein Start kann den Umfang erweitern, aber kein Repository auslassen, das seine Specs brauchen.

Git-Worktrees werden für die ausgewählten Repositorys vorbereitet, bevor die koordinierte Ausführung beginnt. Jeder Dateiverweis und jede Lieferung behält die Identität ihres Repositorys. Eigene Shell-Schritte müssen in Multi-Repository-Läufen ausdrücklich ein Repository als Ziel angeben.

## Die ganze Änderung annehmen

Die Lieferungskarte hat für jedes Repository einen eigenen Abschnitt. Prüfe und integriere sie getrennt. Die gemeinsame Spec ist erst fertig, wenn jede erforderliche Lieferung angenommen ist, auch ein ausdrückliches Ergebnis ohne Änderung. Eine erfolgreiche Integration bleibt festgehalten, auch wenn ein anderes Repository fehlschlägt; löse den offenen Teil und versuche ihn erneut.

Git kann getrennte Repositorys nicht zu einer atomaren Transaktion machen. Nimm nicht an, dass ein grünes Repository bedeutet, dass das ganze Feature geliefert ist.

Ein Mitglied zu ändern oder zu lösen ist gesperrt, solange Specs oder aktive Arbeit darauf verweisen. Das Lösen löscht nie lokale Dateien. Siehe [Lieferentscheidungen](../missions/3-review-and-delivery.md).

## Mit Intent

Ein [Intent](../missions/6-intent-mode.md) kann ebenfalls in mehreren Repositorys arbeiten, jedes in einem eigenen Worktree auf demselben Branch. Die Übergabe liefert einen Pull Request pro Repository. Jede Beschreibung enthält einen Block „Part of a multi-repository change“, der die Schwester-Repositorys mit ihren Pull-Request-Links und „Merge after: …“ auflistet. Ein Repository zu mergen oder zu veröffentlichen, bevor die Repositorys, von denen es abhängt, fertig sind, wird mit **Erst die Pull Requests mergen, von denen er abhängt** abgelehnt; du kannst es nach einer Bestätigung trotzdem erzwingen, mit **Trotzdem ausliefern**.
