# Geplant

Leg deine Specs bereit, und sie starten zur gewählten Uhrzeit von allein, auf diesem Computer, auch wenn du nicht da bist. Am Morgen siehst du, was geliefert wurde und was auf dich wartet.

**Geplant** steht in der Seitenleiste unter **Arbeitsbereich**. Dort siehst du, wann die nächsten Specs starten, und einen Punkt, wenn eine davon dich braucht. Du hast es auch in Companion auf deinem Telefon.

## Sie planen {#schedule}

Wähle **Planen**, oder markiere mehrere Specs auf dem Board und wähle **Planen…**. Der Dialog fragt nach:

- **Wo**: dieser Computer oder [ein anderer von dir](#another-computer), wenn du einen in Specrails Cloud hast.
- **Welche Specs**: die, die sich schon starten lassen und noch keine Uhrzeit haben. **Warum?** sagt dir, was den anderen fehlt. Eine Spec aus einer [Kette](4-chains.md) bringt den Rest ihrer Kette mit, in der Reihenfolge.
- **Wann**: heute Abend, morgen oder an einem anderen Tag, und die Uhrzeit.
- **Danach startet nichts mehr**: die späteste Startzeit. Eine angefangene Spec wird fertig. Für eine Nacht ist es 7:00 Uhr, solange du es nicht änderst.
- **Von meinem Plan frei lassen**: wie viel von deinem Abo für dich bleibt, 20 %, solange du es nicht änderst. Ist weniger übrig, halten die Agenten mit gespeicherter Arbeit an und machen von allein weiter, sobald sich der Plan erneuert, wenn die späteste Startzeit noch nicht erreicht ist. Was du außerhalb von Specrails verbrauchst, zählt auch, denn es ist derselbe Plan. Mit **Nichts** dürfen sie ihn ganz nutzen.
- **Auch ein Limit in Dollar setzen**: was alle zusammen höchstens ausgeben dürfen. Zahlst du nach Nutzung, siehst du dieses Limit zuerst. Erreichen sie es, pausieren sie, bis du es erhöhst. Es kann etwas mehr werden, weil erst am Ende eines Schritts feststeht, was ein Agent ausgibt. Bei einem Abo ist es das, was die Arbeit bei Abrechnung pro Nutzung kosten würde, kein [berechnetes Geld](../insights/1-spend-and-limits.md). Jede Spec behält außerdem ihr eigenes [Limit](2-rules-and-limits.md).
- **Agent** und **Pro Spec**, unter **Ändern**: derselbe Agent für alle, und wie lange jede höchstens arbeiten und wie viel sie ausgeben darf. Lässt du es, wie es ist, baut sie der Agent jeder Mission mit den Regeln jeder Spec.

Bevor du zustimmst, sagt dir ein Satz, wie viele starten, wann, wie viele gleichzeitig und bis wann, und wie viel von deinem Plan jetzt übrig ist.

Um eine einzelne Spec zu planen, wähle **Allein bauen lassen…** und statt **Jetzt** heute Nacht oder **Andere Uhrzeit…**. Bei einem Intent findest du das unter **Wann und Limits…**.

## Bevor sie starten

Jede Spec zeigt **Bereit** oder **Braucht dich**, mit dem, was fehlt, und einem Knopf, um es zu beheben: ein abgemeldeter Agent, Befehle von einem anderen Computer, die du nicht angenommen hast, ein Ordner, der nicht mehr da ist, wo er war. Solange du das nicht behebst, startet diese Spec nicht. Die anderen schon.

Eine halbe Stunde vorher bekommst du nur dann eine Benachrichtigung, wenn noch etwas fehlt. Bei einer Liste, die nach Mitternacht startet, kommt sie um 23:00 Uhr. Hat in dieser Nacht schon eine andere Liste begonnen, kommt sie nicht: Ab dann bleibt alles still.

Du kannst eine geplante Spec weiter bearbeiten: Gebaut wird sie so, wie sie um diese Uhrzeit ist.

Wenn du eine Spec von Hand startest, sagt der Dialog auch, ob in ihrem Projekt etwas fehlt, und du kannst sie trotzdem starten.

## Während sie arbeiten

- Sie starten in der Reihenfolge der Liste, zwei gleichzeitig. Ändern kannst du das in den **Einstellungen**, unter **Rails gleichzeitig**: bis zu vier. Eine Spec, die du von Hand startest, kommt zuerst dran.
- Die Specs einer Kette werden nacheinander gebaut. Hält eine an, warten die dahinter auf dich, und der Rest der Liste läuft weiter.
- Für sie gelten dieselben [Regeln](2-rules-and-limits.md) wie für jede Spec, die [allein gebaut](1-live-or-alone.md) wird. Ist das Nutzungslimit des Anbieters aufgebraucht oder die Verbindung weg, warten sie und machen von allein weiter.
- Stoppen zwei hintereinander aus demselben Grund oder gleich nach dem Start, startet keine weitere, bis du es sagst.
- Nichts, was allein arbeitet, meldet sich nachts mit einem Ton, auch wenn du es von Hand gestartet hast.

Von dem Moment, in dem du etwas planst, bis es fertig ist, hält Specrails den Computer wach. Für einen Tag nach morgen fragt dich der Dialog, ob er bis dahin wach bleiben soll. Lass ihn am Strom, aufgeklappt und Specrails geöffnet. Klappst du ihn zu, geht er in den Ruhezustand.

## Am Morgen {#morning}

Um 7:00 Uhr, oder zur spätesten Startzeit, wenn die danach liegt, fasst eine einzige Benachrichtigung die ganze Nacht zusammen: wie viele Specs geliefert wurden, gestoppt sind oder nicht gestartet sind. Die Seite zeigt zuerst, was auf dich wartet, dann, was geliefert wurde und sich schon [mergen](3-verification-review-and-delivery.md#merging) lässt.

- Eine gestoppte Spec bietet dasselbe wie [jede andere](1-live-or-alone.md): live wieder aufnehmen, mit mehr Spielraum erneut starten oder verwerfen.
- Eine Spec, die zur spätesten Startzeit gerade pausierte, wartet ebenfalls auf dich. Mit **Jetzt weitermachen** geht es weiter.
- Eine Spec, die nicht gestartet ist, wartet auf dich und bleibt gespeichert. Starte sie jetzt oder leg sie auf heute Nacht: Von allein rutscht sie nie in die nächste Nacht.

## Wenn du es dir anders überlegst

- Für die ganze Liste: **Jetzt starten…**, **Uhrzeit und Limits ändern…**, **Specs hinzufügen…** oder **Alle entfernen…**.
- Für eine Spec: Zieh sie an einen anderen Platz, oder wähle **Jetzt starten…**, **Auf eine andere Uhrzeit legen…** oder **Aus der Liste entfernen**. Eine entfernte Spec bleibt gespeichert.
- Schreib in die Mission einer Spec, die gerade arbeitet, und sie macht mit dir weiter. Nach einer halben Stunde ohne Nachricht arbeitet sie wieder allein, oder früher, wenn du **Allein weitermachen lassen…** wählst.

## Auf einem anderen Computer {#another-computer}

Wenn ein Projekt in Specrails Cloud ist, können seine Specs auf einem anderen deiner Computer starten. Wähl ihn oben rechts in **Geplant**, um zu sehen, was er hat, und es von hier aus zu ändern, oder unter **Wo**, wenn du planst oder startest.

- Er muss eingeschaltet sein, mit geöffnetem und aktuellem Specrails, das Projekt haben und [annehmen, was du von diesem aus verlangst](../cloud/3-ask-another-computer.md#accept-orders).
- Uhrzeit, Agenten und Abo sind die jenes Computers.
- Was du von ihm siehst, ist der Stand der letzten Abfrage. **Aktualisieren** fragt ihn erneut.
- Eine Spec, die hier eine Uhrzeit hatte, verlässt diese Liste, wenn du ihr dort eine gibst.

## Sag es in Worten {#words}

- **In einer Mission**: Sag „Leg diese drei auf heute Nacht“. Der Agent zeigt dir seinen Vorschlag auf einer Karte, und nichts startet, bevor du ihn annimmst.
- **Von deinem Assistenten aus**, über [MCP](../integrations/5-mcp-server.md): Er kann planen, ändern, entfernen und starten und dir erzählen, wie die Nacht lief. Bevor er etwas plant oder startet, wartet er auf dein Ja.

## Was es nicht tut

Es weckt keinen Computer aus dem Ruhezustand, mergt nicht, nimmt keine Befehle für dich an und wiederholt sich nicht jede Nacht.
