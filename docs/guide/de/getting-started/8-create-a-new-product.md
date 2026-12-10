# Ein neues Produkt erstellen

Wenn du eine Idee, aber noch keinen Code hast, macht der Project Builder daraus einen Plan, ein neues Repository und einen ersten Satz Specs, die bereit zum Bauen sind.

## Die Idee beschreiben

1. Wähle in der Seitenleiste **Projekt hinzufügen** und dann **Neues Projekt**.
2. Wähle die KI und schreibe ein oder zwei Sätze über deine App. Wenn du lieber nichts entscheiden willst, wähle **Überrasch mich**: Der Builder schlägt alles vor, und du bestätigst oder änderst es.
3. Beantworte die kurzen Fragen des Builders.

In dieser Phase redet und plant der Builder nur. Er arbeitet mit KIs, die in einem schreibgeschützten Modus laufen können, deshalb sind manche vielleicht nicht verfügbar.

Du kannst jederzeit aufhören. Dein Plan wird gespeichert: Wenn du den Builder das nächste Mal öffnest, mach unter **Dort weitermachen, wo du aufgehört hast** weiter.

## Den Blueprint freigeben

Das Panel **Blueprint** füllt sich während des Gesprächs: das Produkt, sein Kernablauf, die Plattform, der Stack, die Meilensteine und alle Annahmen. In Mission ersetzt es das Seitenpanel; siehst du es nicht, zeige die rechte Seitenleiste mit der Schaltfläche in der Titelleiste oder mit **Option+Cmd+B** (**Ctrl+Alt+B**).

Ist alles entschieden, wähle **Freigeben und Specs erzeugen** oder schreibe, was du ändern willst. Der Builder schreibt 5 bis 10 Specs für den ersten Meilenstein und prüft ihre Qualität. Klicke im Panel auf eine Spec, um sie ganz zu lesen.

**Bereit, die Specs zu erstellen?** zeigt, was noch fehlt. Findet die Prüfung Probleme, wähle **Builder um Korrektur bitten**.

## Das Projekt erstellen

Wähle **Specs erstellen**. Bis du das nächste Formular bestätigst, wird nichts auf die Festplatte geschrieben:

- **Projektname** und **Speicherort**: ein neuer Ordner oder ein leerer.
- **KI-Anbieter**: die, die das Projekt nutzen darf.
- **Privates GitHub-Repository erstellen**: optional. Es erscheint, wenn die GitHub CLI installiert ist, und du musst dort angemeldet sein.

**Projekt erstellen** legt den Ordner und sein Git-Repository an, fügt das Projekt zu Specrails hinzu und legt die Specs mit dem Label **M1** in sein Backlog.

## Den ersten Meilenstein starten

Wähle **Meilenstein 1 starten** oder **Projekt öffnen**, um zuerst zu schauen. Um ihn später zu starten, öffne **Blueprint** in der rechten Seitenleiste des Projekts; dort wählst du auch die KI, die ihn ausführt.

Die Specs laufen nacheinander, jede auf einer eigenen Rail, in der Reihenfolge ihrer Abhängigkeiten. **Ist eine Spec fertig gebaut, führt Specrails sie von selbst in deinen lokalen Integrationsbranch zusammen**, sodass die nächste darauf aufbaut. **Automatisch fortfahren** entscheidet, was dann passiert:

- **Ein**: Die nächste Spec startet von allein.
- **Aus**: Specrails hält nach jeder an und wartet auf **Nächstes Rail starten**.

Ein Meilenstein pausiert, wenn eine Spec fehlschlägt oder sich nicht zusammenführen lässt. Dann erscheint er in der [Liste Offen](7-search-inbox-and-live-board.md#inbox) mit **Fortsetzen**. **Kette abbrechen** startet keine weiteren Specs; was schon läuft, läuft weiter.

Willst du jede Änderung prüfen, bevor sie zusammengeführt wird, starte die Specs stattdessen selbst vom Board. Siehe [Rails und Jobs](../pipeline/1-rails-and-jobs.md).

## Die nächsten Meilensteine planen

**Blueprint** zeigt den Fortschritt jedes Meilensteins. Wähle für den nächsten geplanten **M2 generieren**. Der Builder liest den Code, den du jetzt hast, und schlägt seine Specs vor. Passe sie im Gespräch an und füge sie dann mit der Schaltfläche **… Specs als M2 übernehmen** zum Backlog hinzu.

Das funktioniert nur für Projekte, die mit dem Builder erstellt wurden. Für Code, den du schon hast, [füge ein bestehendes Projekt hinzu](4-adding-your-first-project.md).
