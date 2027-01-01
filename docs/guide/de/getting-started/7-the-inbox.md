# Die Liste „Offen“ {#inbox}

Die Schaltfläche **Offen** in der Titelleiste (**Cmd+Shift+I**, **Ctrl+Alt+I** unter Windows und Linux) öffnet die Liste **Offen**: alles, in jedem Projekt, was auf dich wartet. Nichts darin geht weiter, bis du antwortest.

## Was in der Liste steht

| Eintrag | Was auf dich wartet |
| --- | --- |
| **Ein Intent wartet auf dein Wort**, **Eine Frage wartet auf dich** | Ein Intent oder ein ganzer Plan ist gelesen und wartet auf dein Ja oder auf eine Antwort, die nur du geben kannst |
| **Konnte nicht starten** | Du hast Ja zum Bauen einer Spec oder eines Plans gesagt, und etwas hat den Start verhindert. In der Zeile steht, was |
| **Spec gestoppt** | Eine allein gebaute Spec hat gestoppt und sagt, welche Regel sie gestoppt hat. Nimm sie live wieder auf, starte sie mit mehr Spielraum erneut oder verwirf sie |
| **Änderung eines Kriteriums angefragt** | Der Agent bittet darum, ein Kriterium hinzuzufügen, zu ändern oder zurückzuziehen. Nimm es an oder lehne es ab |
| **Bereit: wartet auf dein Wort** | Eine live gebaute Spec hat jede Prüfung bestanden und wartet auf deine Freigabe zum Liefern |
| **Review-Befunde blockieren noch** | Die Reviews sind aufgebraucht, und es bleiben blockierende Befunde. Liefere mit sichtbaren Befunden oder arbeite weiter |
| **Plan fertig** | Alle Specs eines [Plans](../building/4-chains.md) sind gebaut, und was sie geliefert haben, ist noch nicht gemergt. Du erfährst es einmal, für den ganzen Plan. Öffne ihn, um zu sehen, was gebaut wurde, und um es zu mergen |
| **Kette wartet auf eine gestoppte Spec**, **Kette angehalten** | Eine [Kette](../building/4-chains.md) kann erst weitergehen, wenn du handelst |
| **Niemand baut mehr daran** | Der Computer, der an einer Spec oder einer Kette gebaut hat, gehört nicht mehr zu deinen. Du kannst [auf diesem weitermachen](../cloud/2-several-computers.md#continue-here) |
| **Arbeit pausiert** | Ein Ausgabenlimit ist aufgebraucht: Rails warten, bis es zurückgesetzt wird oder du es erhöhst. Siehe [Ausgabenlimits](../insights/1-spend-and-limits.md#daily-budget) |
| **Anmeldung nötig**, **Der Agent scheitert immer wieder**, **Git braucht dich** | Die allein gebauten Specs brauchen einen Agenten oder Git, und nur du kannst das in Ordnung bringen. Die Zeile sagt, was zu tun ist, und steht für alle: Erledige es, klicke auf **Wiederholen**, und sie [machen weiter](../building/1-live-or-alone.md#waits) |
| **Verbindung verloren · wartet auf dich** | Eine Mission konnte ihren KI-Anbieter nicht erreichen und versucht es nicht mehr. Öffne sie, um es erneut zu versuchen |

Die Einträge sind nach Projekt gruppiert. Jede Zeile hat eine Hauptschaltfläche, etwa **Spec öffnen**, **Kette öffnen**, **Mission öffnen**, **Wiederholen** oder **Limit erhöhen**. **Weitere Aktionen** bietet **1 Stunde zurückstellen**, **Bis morgen zurückstellen**, **Erledigt**, **Als gelesen markieren** oder **Als ungelesen markieren** und das Stummschalten des Projekts. Ein zurückgestellter oder erledigter Eintrag kommt von selbst zurück, wenn sich sein Zustand ändert.

Was auf einem anderen deiner Computer auf dich wartet, steht nicht hier: Du siehst es in der Spec oder der Mission. Siehe [von mehreren Computern aus arbeiten](../cloud/2-several-computers.md).

Dieselben Einträge erreichen dein Telefon in [Companion](../integrations/4-mobile-companion.md) und jeden Assistenten, der über [MCP](../integrations/5-mcp-server.md) verbunden ist.

Ist Companion geschlossen, kann dir dein Telefon auch [über die Cloud](../cloud/4-phone-and-notices.md#notices) sagen, was dich braucht.

## Deine Benachrichtigungen wählen {#attention}

Specrails sagt dir Bescheid, wenn etwas dich braucht. Wie, hängt davon ab, wo du gerade bist:

- **Nicht in der App**: eine Systembenachrichtigung.
- **In der App, aber woanders**: ein kleiner Toast.
- **Du schaust es schon an**: nichts.

Unter **Einstellungen ▸ Benachrichtigungen** schaltet **Benachrichtige mich** alles ein oder aus. Unter **Benachrichtige mich bei** wählst du, worüber du hörst: Fragen und Antworten, fertige Reviews (eine Lieferung, die auf dich wartet), Fehlschläge (eine Spec, die gestoppt hat oder ohne dich nicht weiterkommt), Ausgabenlimits und fertige Arbeit, während du weg bist.

Du kannst auch einen Ton hinzufügen, das **Dock-Badge** ausblenden (wie viele Einträge unter „Offen“ du noch nicht gesehen hast) oder ein Projekt ausschalten. Einträge eines stummgeschalteten Projekts erscheinen weiterhin unter „Offen“.
