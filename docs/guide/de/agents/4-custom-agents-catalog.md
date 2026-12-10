# Eigene Agenten hinzufügen

Ein eigener Agent ist eine Rolle, die du selbst schreibst, zum Beispiel eine, die Sicherheits- oder Datenbankänderungen prüft. Füge ihn hinzu, wenn du immer wieder dieselbe spezialisierte Arbeit brauchst.

## Einen erstellen

Öffne die [Seite „Agenten“](1-meet-the-agents.md) und dann **Katalog**. Wähle, wie du anfangen willst:

- **Vorlage**: eine Bibliothek fertiger Agenten für Entwicklung, Tests, Sicherheit, Produkt und mehr. Wähle **Im Studio öffnen →**, um einen anzupassen.
- **Generieren**: Beschreibe den Agenten, und Claude entwirft ihn für dich.
- **Leer**: Schreibe ihn von Grund auf.

Sein Name muss mit `custom-` beginnen. Prüfe den Text und speichere ihn. Später hilft dir **AI Edit**, ihn zu verbessern.

Die drei eingebauten Rollen stehen ebenfalls im Katalog, schreibgeschützt. **Dupliziere** eine, um von ihr auszugehen.

## Einen guten schreiben

Gib ihm genau eine enge Aufgabe. Sag, was er ansehen soll, was er tun muss und was er antworten muss. Zum Beispiel: „Vergleiche eine API-Änderung mit dem Code, der sie aufruft, und liste jede Inkompatibilität auf.“

## Verwenden

Füge den Agenten einem [Profil](2-profiles-and-the-balanced-default.md) hinzu und dazu eine Routing-Regel, die festlegt, welche Aufgaben er bekommt. Arbeit ohne passende Regel geht an den Entwickler. Zeigt keine Regel auf deinen Agenten, warnt dich Specrails beim Speichern.

Eigene Agenten gehören zum Projekt und werden zusammen mit den eigenen Daten von Specrails gespeichert, nicht in deinem Repository. Nimm sie in dein [Backup](../settings/4-where-your-data-lives.md) auf.
