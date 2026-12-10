# Suche, Posteingang und Live-Board

Drei Orte helfen dir, mehrere Projekte gleichzeitig im Blick zu behalten: Die Befehlspalette findet Dinge und führt Aktionen aus, die Liste **Offen** zeigt, was auf dich wartet, und das Live-Board zeigt jeden Lauf in einer Ansicht.

## Mit ⌘K suchen und handeln

Drücke **Cmd+K** (**Ctrl+K** unter Windows und Linux). Bei leerem Feld listet **Weitermachen** deine jüngsten Missionen und Jobs; **Cmd/Ctrl+1** bis **6** öffnet eine direkt. Tippe, um Missionen, Projekte, Specs und letzte Jobs zu durchsuchen, oder beginne mit einem Präfix, um nur eine Quelle zu durchsuchen:

| Präfix | Durchsucht |
| --- | --- |
| `#` | Specs des geöffneten Projekts; `#12` findet Spec 12 |
| `@` | Missionen, nach Titel und Gesprächsinhalt |
| `/` | Desktop- und Projekteinstellungen, direkt am richtigen Block geöffnet |
| `f:` | Dateien des geöffneten Projekts |
| `log:` | Einen kompakten Index der Job-Logs: Befehle, Loop-Namen, Phasen und Fehlerdiagnosen |
| `?` | Die Seiten und Überschriften dieses Leitfadens |
| `>` | Aktionen: neue Spec, eine Spec starten oder verschieben, ihr Review öffnen, einen Intent übergeben oder pausieren, Theme oder Modus wechseln, einen Loop ausführen, rückgängig machen und mehr |

Die Suche ignoriert Groß- und Kleinschreibung sowie Akzente. Aktionen erscheinen nur dort, wo sie funktionieren, und jede zeigt ihr Tastenkürzel.

## Den Posteingang beantworten {#inbox}

Die Schaltfläche **Offen** in der Titelleiste (**Cmd+Shift+I**, unter Windows und Linux **Ctrl+Alt+I**) öffnet die Liste **Offen**: Reviews, über die du entscheiden kannst, Fragen, auf die ein Agent wartet, fehlgeschlagene oder blockierte Läufe, Läufe, die an einem Ausgabenlimit pausiert sind, Jira-Updates, die sich nicht synchronisieren ließen, pausierte Meilensteine und Missionskarten, die auf deine Entscheidung warten, nach Projekt gruppiert.

Jede Zeile hat eine Hauptschaltfläche, zum Beispiel **Review öffnen**, **Antworten**, **Fortsetzen**, **Erneut versuchen** oder **Limit erhöhen**. **Weitere Aktionen** bietet **1 Stunde zurückstellen**, **Bis morgen zurückstellen**, **Fertig**, **Als gelesen markieren** oder **Als ungelesen markieren** sowie das Stummschalten des Projekts. Ein zurückgestellter oder erledigter Eintrag kommt von selbst wieder, wenn sich sein Zustand ändert.

## Jeden Lauf auf dem Live-Board verfolgen {#live-board}

Öffne das **Live-Board** über die Titelleiste oder mit **Cmd+Shift+B** (**Ctrl+Shift+B**). **Nach Status** zeigt **Erfordert Aufmerksamkeit** (dieselben Einträge und dieselbe Zahl wie in der Liste Offen), **In Arbeit** und **Heute erledigt**; **Nach Mission** gruppiert Läufe unter der Mission, die sie gestartet hat. Jede Karte zeigt Zustand, Schritt, Engine, verstrichene Zeit, die Kosten, wenn bekannt, und dieselbe Hauptaktion wie die Liste Offen. Die Kosten eines Laufs sind mit **~** markiert, wenn sie geschätzt sind. Filtere nach Projekt, Art oder Engine. In der nativen App öffnet sich das Board in einem eigenen Fenster, sodass du es auf einem zweiten Bildschirm lassen kannst.

## Deine Benachrichtigungen wählen {#attention}

Specrails sagt dir Bescheid, wenn etwas dich braucht. Wie, hängt davon ab, wo du bist:

- **Außerhalb der App**: eine Systembenachrichtigung.
- **In der App, an anderer Stelle**: ein kleiner Toast.
- **Du schaust schon hin**: nichts. Eine Ausnahme ist ein Lauf, der stehen geblieben ist: Er benachrichtigt dich immer.

Unter **Einstellungen ▸ Benachrichtigungen** schaltet **Benachrichtige mich** alles ein oder aus. Unter **Benachrichtige mich bei** wählst du, wovon du hörst:

| Kategorie | Du hörst davon, wenn |
| --- | --- |
| **Fragen und Antworten** | Ein Agent auf deine Antwort wartet oder eine Mission geantwortet hat |
| **Bereite Reviews** | Eine Lieferung oder ein Pull Request auf deine Entscheidung wartet |
| **Fehler** | Ein Lauf fehlgeschlagen ist, blockiert wurde oder nicht mehr vorankommt |
| **Ausgabenlimits** | Ein Lauf an einem Ausgabenlimit oder am Nutzungslimit des Anbieters pausiert hat |
| **Fertige Jobs** | Ein Job abgeschlossen wurde, während du nicht in der App warst |

Du kannst auch einen Ton hinzufügen, das **Dock-Badge** ausblenden (wie viele Einträge in Offen du noch nicht gesehen hast) oder ein Projekt ausschalten. Einträge eines stummgeschalteten Projekts erscheinen weiterhin in der Liste Offen.
