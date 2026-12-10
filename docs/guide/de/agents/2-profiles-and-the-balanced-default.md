# Profile verwenden

Ein Profil legt fest, welches Modell jede Agentenrolle nutzt. So kannst du pro Rail einen Satz Modelle wählen. Profile sind optional: Ohne Profil verwendet jede Rolle ihr übliches Modell.

## Dein erstes Profil anlegen

Öffne die [Seite „Agenten“](1-meet-the-agents.md) und ihren Tab **Profile**. Solange es noch kein Profil gibt, hast du zwei Möglichkeiten:

- **Aus aktuellen Agents migrieren** erstellt ein Profil namens `default` mit den drei Rollen und dem Standardmodell deines Anbieters. Fang hier an.
- **Leeres Profil** beginnt ohne Inhalt.

Profile funktionieren mit Claude. Codex und lokale Engines nutzen sie nicht.

## Auf einer Rail verwenden

Sobald ein Projekt ein Profil hat, erscheint auf seinen Rails eine Profilauswahl, wenn sie Implement mit Claude ausführen. Wähle ein Profil oder **Kein Profil**; die Rail merkt sich die Auswahl.

Die Auswahl steht beim Start fest. Wenn du ein Profil später änderst oder löschst, ändert das nichts an einem Lauf, der schon läuft.

Wählst du keins, verwendet Specrails das Profil namens `default`, falls es existiert.

## Profile vergleichen

Lass ähnliche Specs mit unterschiedlichen Profilen laufen und öffne dann den Tab **Nutzung**. Er zeigt pro Profil die Jobs, wie viele erfolgreich waren, wie lange sie gedauert haben und wie viele Tokens sie verbraucht haben. Ein günstigeres Modell, das mehr Wiederholungen braucht, spart vielleicht gar nichts.

Weiter: [ein Modell pro Rolle wählen](3-customizing-models-per-agent.md).
