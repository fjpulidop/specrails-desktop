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
- Etwas, das der Agent braucht, fehlt gerade, etwa die Verbindung oder Spielraum im Tarif des Anbieters: Sie wartet, versucht es immer wieder und setzt von selbst fort.
- Die App startet neu: Das Rail setzt fort.
- Nach der Lieferung schlagen die Checks des Pull Requests fehl, oder er lässt sich nicht mehr sauber mergen: Sie weckt den Agenten, um das zu beheben.

**Was die Aufsicht getan hat** im Spec-Panel listet jedes dieser Ereignisse, eine Zeile pro Ereignis.

Zwei Rails arbeiten gleichzeitig, es sei denn, du wählst unter **Rails gleichzeitig** (**Einstellungen**) eine andere Zahl, höchstens vier. Die übrigen zeigen **Wartet auf einen Platz**, bis einer frei wird.

## Während ein Rail wartet {#waits}

Was vorübergeht, stoppt eine Spec nicht. Sie zeigt **Pausiert** und den Grund, mit der Uhrzeit des nächsten Versuchs, und macht von selbst weiter, sobald ihr Agent eine Antwort bekommt:

| Was sie zeigt | Worauf sie wartet |
| --- | --- |
| **Pausiert: Nutzungslimit** | Auf Spielraum im Tarif des Anbieters |
| **Pausiert: keine Verbindung** | Auf das Netzwerk |
| **Pausiert: Dienst gestört** | Auf den Dienst des Anbieters |
| **Pausiert: Anmeldung nötig** | Auf deine Anmeldung: Der [Posteingang](../getting-started/7-the-inbox.md) sagt, was zu tun ist |
| **Pausiert: Fehler beim Agenten** | Darauf, dass ihr Agent wieder funktioniert. Dauert das eine halbe Stunde, sagt dir der Posteingang Bescheid |
| **Pausiert: Ausgabenlimit** | Darauf, dass ein [Ausgabenlimit](../insights/1-spend-and-limits.md#daily-budget) zurückgesetzt wird oder du es erhöhst |

Sie versucht es nach einer Minute wieder, dann immer seltener, mindestens aber jede halbe Stunde. Eine Spec versucht es für alle, die auf dasselbe warten. **Wiederholen** versucht es sofort.

Die Wartezeit zählt nicht zum Limit, und die Stunden, in denen dein Computer im Ruhezustand ist, auch nicht. Solange sie auf etwas wartet, das von selbst zurückkommt, hält Specrails den Computer wach, höchstens sechs Stunden. Ein zugeklappter Laptop geht trotzdem in den Ruhezustand, und die Rails machen weiter, wenn du ihn aufklappst.

Eine fertige Spec, die nicht geliefert werden kann, weil die Verbindung fehlt oder Git eine Anmeldung verlangt, behält ihre Arbeit und wird geliefert, sobald es geht.

## Zwischen beiden wechseln

- **Von live zu allein**: **Allein weitermachen lassen…**. Dasselbe Gespräch, dieselbe Arbeitskopie; der Agent macht weiter, ohne zu fragen.
- **Von allein zu live**: Schreib in sein Gespräch, oder wähle **Live mit ihm arbeiten**. Die Aufsicht hört auf zu drängen, und der Agent antwortet dir. Wenn du nur schreibst und danach eine halbe Stunde lang niemand schreibt, macht der Agent allein weiter; mit **Live mit ihm arbeiten** bleibt er bei dir.

## Wenn ein Rail stoppt

Eine allein gebaute Spec stoppt nur, wenn eine Regel sie stoppt oder wenn sie etwas braucht, das nur ein Mensch hat (einen Schlüssel, ein Konto, eine Berechtigung). Sie stoppt sauber: Der Agent hält fest, wo er steht, die Arbeit bleibt in ihrer Arbeitskopie, und die Spec zeigt **Gestoppt durch** und die Regel. Ist ihr letzter Zug fehlgeschlagen, zeigt sie auch, was der Anbieter geantwortet hat. Die Liste „Offen“ zeigt sie, mit drei Möglichkeiten:

- **Live wieder aufnehmen**: mit dem Agenten im Gespräch weitermachen.
- **Mit mehr Spielraum erneut starten…**: ihr geben, was ihr fehlte, etwa ein höheres Limit, und sie erneut starten. Sie macht dort weiter, wo sie gestoppt hat: dieselbe Arbeit, dieselben Entscheidungen und Befunde.
- **Verwerfen**: die Spec fallen lassen. Ihre Arbeit bleibt, und sie lässt sich wiederherstellen.

## Die Liste der Rails {#rails-list}

**Rails** listet jede Spec, die der Agent allein baut: in der rechten Hälfte des Boards und im Seitenpanel einer Mission. Jede Zeile zeigt ihren Zustand (**Wartet auf einen Platz**, **Arbeitet allein**, **Liefert**, **Beobachtet die Checks**, **Pausiert** und warum, mit **Wiederholen**, **Geliefert** oder **Gestoppt**), Zeit und Ausgaben im Verhältnis zu ihrem Limit und die letzte Zeile der Aufsicht. Klicke auf eine Zeile, um ihr Gespräch zu öffnen. Eine Spec, die zu einer Kette gehört, erscheint stattdessen auf der Karte ihrer Kette, mit denselben Angaben.
Die Liste hat zwei Tabs. **Aktiv** zeigt, was läuft, auf dich wartet oder noch gemergt werden muss, und noch nicht gestartete Pläne. **Archiviert** zeigt Abgeschlossenes und Abgebrochenes, das Neueste zuerst: Klicke auf eine Kette, um ihre Specs zu sehen. Alles wechselt von selbst.

Wenn ein Rail liefert oder stoppt, darum bittet, ein Kriterium zu ändern, oder deine Anmeldung braucht, bekommst du eine Benachrichtigung auf dem Desktop und, solange Companion offen ist, auf dem Telefon.

Ist Companion geschlossen, kann dir dein Telefon [über die Cloud](../cloud/4-phone-and-notices.md#notices) Bescheid sagen.
