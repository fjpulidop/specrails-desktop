# Vom Intent zur Spec

Bevor etwas gebaut wird, schreibt der Agent als **Intent** auf, was du willst. Ist er vollständig und hast du ihn angenommen, speicherst du ihn als **Spec**: Ab dann ist sie das, was der Agent baut, und ihre Kriterien ändern sich nur noch per Änderungsantrag.

## Die Intent-Karte

Hat der Agent dich verstanden, legt er den Intent vor. Eine Zeile über dem Nachrichtenfeld zeigt ihn, und das **Spec-Panel** öffnet sich beim ersten Mal von selbst. Du kannst jedes Feld von Hand korrigieren oder es dem Agenten sagen.

| Feld | Was hineingehört |
| --- | --- |
| **Titel** | Eine Zeile, die es benennt |
| **Problem** | Warum es sich lohnt |
| **Ergebnis** | Was wahr sein wird, wenn es fertig ist |
| **Kriterien** | Jedes etwas, das sich jeder ansehen und mit Ja oder Nein beantworten kann |
| **Rahmenbedingungen** | Was eingehalten werden muss: Technik, Kompatibilität, Stil |
| **Außerhalb des Umfangs** | Was nicht angefasst werden soll |
| **Offene Fragen** | Was der Agent beim Lesen des Codes nicht klären konnte |
| **Repositorys** | Bei mehreren Repositorys: die, die seine Arbeit ändert |

Ein Intent sagt, was und warum, nie wie. Das Wie ist Sache des Agenten. Musst du einen Teil des Wie vorgeben, schreib ihn unter **Rahmenbedingungen**. In einem Projekt mit mehreren Repositorys sagt **Repositorys**, welche seine Arbeit ändert. Der Agent erkennt sie beim Lesen des Codes; du korrigierst sie im Intent oder in der gespeicherten Spec, bis sie gebaut wird. Ohne sie wird er weder gespeichert noch gebaut.

## Die Kriterien annehmen

Die Kriterien gehören dir. Der Agent schlägt ihren Wortlaut vor, markiert mit **Vom Agenten formuliert**; keines zählt, bevor du es mit **Annehmen** annimmst (**Alle N offenen annehmen** nimmt alle). Du kannst sie ändern, entfernen oder mit **Kriterium hinzufügen** ergänzen.

Jedes Kriterium hat eine Art:

- **Prüfbar**: Ein Test oder ein Nachweis wird es zeigen.
- **Dein Urteil**: Nur du kannst sagen, ob es erfüllt ist, zum Beispiel „es wirkt ruhig“. Es hält eine Lieferung nie auf; die Lieferung listet es für dich zum Ansehen auf.

## Die offenen Fragen klären

Beantworte jede Frage oder wähle **Entscheide du**: Der Agent entscheidet dann beim Bauen und hält fest, warum.

## Mit einem neuen Leser prüfen

Bevor er gespeichert wird, gibt Specrails den Intent einem neuen Leser: einem anderen Modell, das dein Gespräch nicht gesehen hat, genau so, wie ihn ein Agent bekäme, der ihn allein baut. Der Leser markiert vage Kriterien, Teile des Ergebnisses, die kein Kriterium abdeckt, und alles, was er raten müsste. Er kann vorschlagen, einen Intent aufzuteilen, der zwei unabhängige Ergebnisse enthält.

Jede Markierung steht neben dem, was sie betrifft. Wähle **Vorschlag übernehmen** oder **Als Kriterium hinzufügen**, formuliere es selbst um oder wähle **Passt so**. Eine Markierung, die eine Frage stellt, hat ein eigenes Antwortfeld: Schreib Deine Antwort oder wähle **Überlass es dem Agenten**. In beiden Fällen wird sie zu einer der offenen Fragen. Der Agent im Gespräch sieht dieselben Markierungen und kann helfen, sie zu klären. **Mit neuem Leser prüfen** liest ihn erneut; nach dem ersten Lesen wird nur gelesen, was sich geändert hat.

## Auto Check machen lassen

**Auto Check** klärt alles für dich, Durchgang für Durchgang, bis die Spec gespeichert ist. Er akzeptiert die Kriterien, überlässt alle Fragen dem Agenten, übernimmt die Vorschläge des Lesers und lässt erneut lesen, was sich geändert hat. Die Schaltfläche zeigt den aktuellen Durchgang. Er macht höchstens 4 Durchgänge, und jeder ist ein Aufruf des Modells der Mission.

Er braucht einen Titel, ein Problem, ein Ergebnis und mindestens ein Kriterium (und die Repositorys, wenn es mehrere gibt). **Stoppen** beendet ihn, eine Änderung am Intent ebenso; was geklärt war, bleibt. Lässt sich etwas nicht ohne dich klären, hält er an und sagt es. Am Ende listet er die umformulierten und hinzugefügten Kriterien und die dem Agenten überlassenen Fragen auf: Sieh sie dir vor dem Bauen an, denn du hast sie noch nicht gelesen.

In einem Plan mit mehreren Intents macht **Auto Check für alle** dasselbe mit jedem, der Reihe nach, und speichert jeden. Braucht dich einer, lässt er ihn stehen und macht mit dem nächsten weiter; **Stoppen** beendet den ganzen Durchlauf. Jede Zeile sagt danach, was in dieser Spec geklärt wurde. Den Plan startet er nie.

## Ihn speichern

**Vor dem Speichern noch offen** listet auf, was fehlt: ein Titel, ein Problem, ein Ergebnis, mindestens ein Kriterium, Kriterien, die auf deine Annahme warten, Fragen, die weder beantwortet noch dem Agenten überlassen sind, und nicht geklärte Markierungen des Lesers. Fehlt nichts mehr, wähle **Als Spec speichern**.

Eine gespeicherte Spec bekommt ihre Nummer und erscheint auf dem Board. Dann bau sie: **Live bauen** oder **Auf einem Rail starten…**. Siehe [live oder allein](../building/1-live-or-alone.md). Oder lass sie gespeichert und bau sie später.

## Ein Plan aus mehreren Specs

Für etwas Größeres kann der Agent mehrere Intents in einer Reihenfolge vorlegen: einen Plan. Ein Streifen über dem Nachrichtenfeld zeigt ihn (**Plan mit N Specs**). Jeder Intent wird wie jeder andere angenommen, gelesen und gespeichert. Sind alle gespeichert, kann der Plan als [Kette](../building/4-chains.md) gestartet werden.

## Specs ohne Gespräch

Ein über [MCP](../integrations/5-mcp-server.md) verbundener Assistent kann ebenfalls einen Intent vorlegen. Er durchläuft dieselben Prüfungen, und das Speichern bleibt deine Sache. Eine ältere Spec ohne Kriterien öffnet sich beim ersten Bauen als Intent.
