# Hintergrundprozesse

Startet ein Agent etwas, das weiterläuft, etwa den Server deiner App, behält Specrails es im Blick: Du kannst seine Ausgabe lesen, die App öffnen und es stoppen.

## Sehen, was läuft

Klicke in einer Mission neben dem Nachrichtenfeld auf **Prozesse**. Die Liste zeigt, was gerade läuft und was vorher lief. Klicke auf einen Prozess, um seine Logs zu sehen; du kannst sie durchsuchen, die Ansicht anhalten und das Angezeigte kopieren oder herunterladen.

Stellt der Prozess deine App bereit, enthält **App-Adressen** den Link für diesen Computer und, wenn der Agent sie freigegeben hat, den für **Dein Netzwerk**, damit du sie auf dem Smartphone öffnen kannst.

Die Arbeitskopie jeder Spec hat ihren eigenen Portbereich, sodass zwei gleichzeitig gebaute Specs jeweils ihre App starten können, ohne sich in die Quere zu kommen. Siehe [Arbeitskopien und Ports](../building/5-checkouts-and-ports.md#ports).

Specrails behält den Verlauf bis zu 30 Tage, und nicht unbegrenzt: Die älteste Ausgabe geht zuerst. Wenn du eine Mission oder ein Projekt löschst, wird auch der zugehörige Verlauf gelöscht.

## Einen Prozess stoppen

Drücke **Prozess stoppen**. Klappt es nicht, versuch es erneut. Wird eine Spec geschlossen oder verworfen, werden die Prozesse gestoppt, die ihr Bau laufen gelassen hat.

**Getrennt** bedeutet, dass Specrails neu gestartet ist und diesen Prozess nicht mehr beobachtet. Er läuft vielleicht noch, prüfe es also selbst; Specrails stoppt ihn nicht für dich.

## Sehen, was die App verbraucht

Während Arbeit läuft, zeigt die Statusleiste **App-Ressourcen**. Klicke darauf für CPU und Arbeitsspeicher von allem, was Specrails gestartet hat.

## Den Computer wach halten

Ein schlafender Computer stoppt die Agenten. Schalte in der Desktop-App **Computer wach halten** unter **App-Ressourcen** ein oder finde es in der Befehlspalette (**Cmd+K**, oder **Ctrl+K** unter Windows und Linux). Der Bildschirm kann sich trotzdem ausschalten. Eine Tasse in der Statusleiste zeigt, dass es eingeschaltet ist; klicke darauf, um den Ruhezustand wieder zu erlauben.
