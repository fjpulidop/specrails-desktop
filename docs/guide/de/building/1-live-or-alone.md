# Eine Spec live oder allein bauen

Ein Agent baut eine Spec vom Anfang bis zur Lieferung, im eigenen Gespräch der Spec. Er arbeitet in einer eigenen Arbeitskopie, auf seinem eigenen Branch, nie in deinem Projektordner. Er kann lesen, planen, Code schreiben, das Projekt und seine Tests ausführen und Sub-Agenten nutzen. Was sich ändert, ist, ob du dabei bist.

## Live

Wähle **Jetzt bauen**, beim Intent oder bei einer gespeicherten Spec. Du bleibst im Gespräch (das Panel zeigt **Mit dir**), und der Agent fragt dich, bevor er:

- ein Kriterium ändert,
- etwas außerhalb der Spec repariert,
- den Pull Request öffnet: Wenn alles bestanden ist, wartet **Alles bestanden. Liefern?** auf dein **Liefern**.

Er fragt bei Zweifeln, die das Ergebnis verändern würden. Was du zwischendurch verlangst, kommt mit deinen Worten in die Spec und wird nachgewiesen wie der Rest. Standardmäßig gibt es kein Limit für Zeit oder Ausgaben: Du schaust ja zu.

## Allein, auf einem Rail

Wähle **Allein bauen lassen**. Ein Intent geht direkt mit den Regeln des Projekts auf ein Rail; **Limits…** zeigt sie dir vorher. Bei einer gespeicherten Spec öffnet **Allein bauen lassen…** den Dialog: das **Limit** der Spec (die längste Zeit, die der Agent arbeiten darf, und der höchste Betrag, den er ausgeben darf) und die anderen Regeln unter **Weitere Regeln**. **Starten** legt los (das Panel zeigt **Auf einem Rail**).

Hast du mehr als einen Computer und liegt das Projekt in einem Cloud-Profil, hat der Dialog außerdem **Wo**: dieser Computer oder [ein anderer von deinen](../cloud/3-ask-another-computer.md#where).

Niemand ist dabei, also fragt der Agent nicht: Er entscheidet und hält fest, warum, repariert alles, was zwischen ihm und der Lieferung steht, und liefert selbst. Eine **Aufsicht** hält ihn innerhalb der [Regeln](2-rules-and-limits.md) der Spec in Gang:

- Ein Zug endet ohne Lieferung: Sie sagt dem Agenten, er soll weitermachen.
- Der größte Teil des Limits ist verbraucht: Sie sagt dem Agenten, er soll zu einer Lieferung kommen.
- Derselbe Fehler immer wieder: zuerst eine Warnung, den Ansatz zu ändern, dann ein Stopp.
- Der Agent kann gar nicht arbeiten (sein Anbieter verlangt eine Anmeldung, oder sein Programm startet nicht): Nach zwei oder drei Versuchen hält die Spec an und sagt dir, warum.
- Das Nutzungslimit des Anbieters, eine verlorene Verbindung oder ein aufgebrauchtes [Ausgabenlimit](../insights/1-spend-and-limits.md#daily-budget): Sie wartet und setzt fort. Wartezeit zählt nicht.
- Die App startet neu: Das Rail setzt fort.
- Nach der Lieferung schlagen die Checks des Pull Requests fehl, oder er lässt sich nicht mehr sauber mergen: Sie weckt den Agenten, um das zu beheben.

**Was die Aufsicht getan hat** im Spec-Panel listet jedes dieser Ereignisse, eine Zeile pro Ereignis.

Nur eine begrenzte Zahl von Rails arbeitet gleichzeitig; die übrigen zeigen **Wartet auf den Start**, bis ein Platz frei wird.

## Zwischen beiden wechseln

- **Von live zu allein**: **Allein weitermachen lassen…**. Dasselbe Gespräch, dieselbe Arbeitskopie; der Agent macht weiter, ohne zu fragen.
- **Von allein zu live**: Schreib in sein Gespräch, oder wähle **Live mit ihm arbeiten**. Die Aufsicht hört auf zu drängen, und der Agent antwortet dir.

## Wenn ein Rail stoppt

Eine allein gebaute Spec stoppt nur, wenn eine Regel sie stoppt oder wenn sie etwas braucht, das nur ein Mensch hat (einen Schlüssel, ein Konto, eine Berechtigung). Sie stoppt sauber: Der Agent hält fest, wo er steht, die Arbeit bleibt in ihrer Arbeitskopie, und die Spec zeigt **Gestoppt durch** und die Regel. Die Liste „Offen“ zeigt sie, mit drei Möglichkeiten:

- **Live wieder aufnehmen**: mit dem Agenten im Gespräch weitermachen.
- **Mit mehr Spielraum erneut starten…**: ihr geben, was ihr fehlte, etwa ein höheres Limit, und sie erneut starten. Sie macht dort weiter, wo sie gestoppt hat: dieselbe Arbeit, dieselben Entscheidungen und Befunde.
- **Verwerfen**: die Spec fallen lassen. Ihre Arbeit bleibt, und sie lässt sich wiederherstellen.

## Die Liste der Rails {#rails-list}

**Rails** listet jede Spec, die der Agent allein baut: in der rechten Hälfte des Boards und im Seitenpanel einer Mission. Jede Zeile zeigt ihren Zustand (**Wartet auf den Start**, **Arbeitet allein**, **Liefert**, **Beobachtet die Checks**, pausiert wegen eines Nutzungslimits, der Verbindung oder eines Ausgabenlimits, **Geliefert** oder **Gestoppt**), Zeit und Ausgaben im Verhältnis zu ihrem Limit und die letzte Zeile der Aufsicht. Klicke auf eine Zeile, um ihr Gespräch zu öffnen. Eine Spec, die zu einer Kette gehört, erscheint stattdessen auf der Karte ihrer Kette, mit denselben Angaben.
Die Liste hat zwei Tabs. **Aktiv** zeigt, was läuft, auf dich wartet oder noch gemergt werden muss, und noch nicht gestartete Pläne. **Archiviert** zeigt Abgeschlossenes und Abgebrochenes, das Neueste zuerst: Klicke auf eine Kette, um ihre Specs zu sehen. Alles wechselt von selbst.


Wenn ein Rail liefert oder stoppt oder darum bittet, ein Kriterium zu ändern, bekommst du eine Benachrichtigung auf dem Desktop und, solange Companion offen ist, auf dem Telefon.

Ist Companion geschlossen, kann dir dein Telefon [über die Cloud](../cloud/4-phone-and-notices.md#notices) Bescheid sagen.
