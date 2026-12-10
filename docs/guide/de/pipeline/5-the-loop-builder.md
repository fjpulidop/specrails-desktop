# Einen wiederverwendbaren eigenen Loop bauen {#loop-builder}

Ein Loop ist der Ablauf, dem eine Rail folgt: verbundene Schritte, die sich wiederholen, bis die Arbeit erledigt ist. **Loops** enthält die, die zur App gehören, die, die du selbst baust, und eine Galerie mit Vorlagen. Sie werden von allen deinen Projekten gemeinsam genutzt.

## Von einem vorhandenen ausgehen

- **Integriert.** **Implement** und **PR-CI reparieren** gehören zur App, dazu **Auf Mobilgerät testen** mit dem Plugin für mobiles Testen. Du kannst sie bearbeiten: Nach dem Veröffentlichen wird deine Version überall genutzt. **Original wiederherstellen** geht zurück zu dem, der mit der App kam, und **Duplizieren** macht eine getrennte Kopie. Sie lassen sich nicht löschen.
- **Vorlagen.** Klicke **Vorlage verwenden**, um eine Kopie zu bekommen, passe sie an und veröffentliche sie. **Freestyle** gibt die Spec zum Beispiel mit voller Freiheit ans Modell, **SDD Quick (OpenSpec)** folgt einem kurzen Spec-first-Ablauf, und **Drift-Prüfung** vergleicht deine Specs mit dem Code, ohne etwas zu ändern. Vorlagen mit der Markierung **Spec nötig** laufen auf einer Rail; solche mit **Eigenständig** laufen aus **Loops**.
- **Von vorne.** Klicke **Neuer Loop**.

## Ihn bauen

Ziehe Schritte aus der Liste links und verbinde sie. Wähle einen Schritt, um ihn einzustellen. Die wichtigsten Arten sind:

- **KI**: ein Prompt oder eine Agentenrolle, die die Arbeit macht.
- **Prüfen** und **Shell**: führen deine Prüfungen oder einen Befehl aus.
- **Entscheidung** und **Bedingung**: wählen, wohin es als Nächstes geht. So wiederholt sich ein Loop.
- **Freigabe** und **Frage**: warten auf dich.
- **Ende**: endet mit Erfolg oder Fehler.

Der Weg, den die Pfeile zeichnen, ist die Reihenfolge der Schritte. **Anordnen** räumt die Fläche auf. Ein Panel listet die Probleme, die du beheben musst, und **Vorschau** zeigt, was jeder Schritt senden wird, ohne etwas auszuführen.

Ein guter Loop prüft seine eigene Arbeit: Nach jeder Änderung führt er eine Prüfung aus, und schlägt sie fehl, schickt er den Fehler zur Korrektur zurück. Gib jeder Rolle nur den Zugriff, den sie braucht.

## Agenten, Modelle und Aufwand

Wähle einen Agentenschritt, um seinen Anbieter, sein Modell und den Denkaufwand zu wählen, oder lass sie leer, um die der Mission oder der Rail zu verwenden. Schritte mit derselben Rolle in einem Loop teilen sich diese Einstellungen.

## Limits setzen

Öffne **Erweiterte Einstellungen ▸ Ausführungslimits**, damit ein Loop nie endlos läuft:

| Limit | Was es tut |
| --- | --- |
| **Maximale Iterationen** | Wie oft er im Kreis laufen darf |
| **Timeout (Min.)** | Wie lange der ganze Lauf dauern darf. 0 heißt kein Zeitlimit |
| **Max. Kosten ($)** | Hält vor dem nächsten Schritt an, sobald der Lauf so viel gekostet hat. Es kann um einen Schritt überschritten werden |

## Veröffentlichen und ausführen

Ein Loop ist ein **Entwurf**, bis du **Veröffentlichen** drückst. Während du einen veröffentlichten Loop bearbeitest, nutzen Rails weiter die zuletzt veröffentlichte Version. Einen Loop kannst du nicht ändern oder löschen, solange er läuft.

Veröffentlichte Loops, die eine Spec brauchen, erscheinen in der Loop-Auswahl der Rail. Andere starten mit **Ausführen**, wo du Projekt, Anbieter und Modell wählst und optional **Pausieren und nachfragen bei (USD)**, einen Betrag, bei dem der Lauf dich fragt, ob er weitermachen soll.

Wähle in einem Projekt mit mehreren Repositorys das Repository jedes Befehls.

Mit **Exportieren** und **Importieren** verschiebst du Loops zwischen Computern.

## Ältere Loops umwandeln

Loops, die mit der früheren Engine gemacht wurden, starten vielleicht nicht mehr. Sagt das eine Rail, öffne den Loop in **Loops** und wähle **In Core umwandeln**. Es speichert einen Entwurf; prüfe ihn und veröffentliche ihn. Das Original lässt sich weiterhin exportieren.

**Core-Migrationsprüfung** erscheint, solange du ältere Loops hast. Drücke **Prüfen**, um zu sehen, welche Aufmerksamkeit brauchen. Es ändert nichts.
