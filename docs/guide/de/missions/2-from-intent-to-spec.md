# Vom Intent zur Spec

Sag, was du willst. Der Agent sieht sich dein Projekt an und schreibt deinen Wunsch als **Intent** auf: was du danach tun kannst und woran du erkennst, dass es fertig ist. Du liest eine Karte und drückst einen Knopf. Von da an ist der Intent eine **Spec**: das, was der Agent baut und woran seine Arbeit geprüft wird.

## Was passiert

1. **Du sagst, was du willst**, mit deinen Worten, in einer Mission.
2. **Der Agent sieht sich dein Projekt an.** Solange er den Intent festlegt, liest er nur: Er kann nichts ändern. Liegt dein Ordner hinter dem [Integrations-Branch](../building/5-checkouts-and-ports.md), von dem aus gebaut wird, sieht er sich an, was in diesem Branch ist, und die Karte sagt es dir.
3. **Er legt den Intent vor**, auf einer Karte. Eine Zeile über dem Nachrichtenfeld zeigt ihn, und das Panel öffnet sich beim ersten Mal von selbst; **Esc** schließt es.
4. **Auto Check liest ihn** mit frischem Blick, und der Agent klärt, was dabei auffällt.
5. **Du sagst Ja.** Auf das Lesen musst du nicht warten: Drück den Knopf, und es geht weiter, sobald der Intent gelesen ist. Fällt etwas auf, das nur du beantworten kannst, geht es nicht weiter, und die Karte sagt es dir.

## Was auf der Karte steht

| Auf der Karte | Was es dir sagt |
| --- | --- |
| Der Titel und die erste Zeile | Was du tun kannst, wenn es fertig ist |
| **Das entscheidest du** | Was nur du beantworten kannst, höchstens drei Fragen |
| **Wenn es fertig ist** | Die Kriterien: was stimmen muss, je eine Zeile, und wie es geprüft wird |
| **Das mache ich, wenn du nichts sagst** | Was der Agent für dich entschieden hat, warum, und wie es auch anders geht |
| **So wirst du es sehen** | Was du als Erstes tust, um es laufen zu sehen |
| **Achtung** | Über den Knöpfen: was sich nicht rückgängig machen lässt oder was andere bemerken werden |
| **Was danach kommt** | Was du dir gewünscht hast und was dieser Intent auf später verschiebt |
| Am Ende, eingeklappt | **Problem**, **Was ich weglasse**, **Was einzuhalten ist**, **Was ich gefunden habe** und was **Auto Check** gesagt hat |

Ein Intent sagt, was und warum, nie wie. Ist dir ein Teil des Wie wichtig, sag es: Es steht dann unter **Was einzuhalten ist**. Ändert sich der Aufbau eines Bildschirms, fügt der Agent von sich aus eine Skizze hinzu. Bei mehreren Repositorys sagt die Karte auch, welche die Arbeit ändert.

## Beantworte, was bei dir liegt

Jede Frage bringt die Antworten mit, die zu deinem Projekt passen, und ein Beispiel mit Zahlen, wenn es hilft. Wähle eine, schreib deine eigene unter **Etwas anderes…** oder wähle **Den Agenten entscheiden lassen**. Was deine Antwort hinzufügt oder wegnimmt, steht direkt unter der Frage. Ändert sie etwas, das nicht vorbereitet war, schreibt der Agent es hinein, und es wird noch einmal gelesen; sagst du inzwischen Ja, wartet dein Ja darauf.

**Empfohlen** ist eine Antwort nur, wenn deine eigenen Worte oder dein Projekt sie verlangen oder wenn fast jeder sie wählen würde. Lässt du die Frage stehen, gilt mit deinem Ja diese Antwort, und die Karte sagt es neben den Knöpfen. Ergäbe jede Antwort etwas anderes, ist keine empfohlen, und die Frage wartet auf dich: Bis du sie beantwortest, wird nichts gespeichert oder gebaut.

## Ändere, was dir nicht gefällt

- **Was der Agent entschieden hat**: Wähle den anderen Weg oder schreib, was du stattdessen willst. **So lassen, wie es war** nimmt es zurück.
- **Ein Kriterium**: Überschreib es, entferne es oder wähle **Kriterium hinzufügen**.
- **Alles andere**: Überschreib es auf der Karte oder sag es dem Agenten im Gespräch.

Was du von Hand änderst, wird vor dem Bauen noch einmal gelesen. Formuliert der Agent etwas um, das du geschrieben hast, zeigt die Karte, was vorher dort stand.

Manche Kriterien kannst nur du beurteilen, zum Beispiel „es wirkt ruhig“. Bei ihnen steht **Dein Urteil**, und sie halten eine Lieferung nie auf: Die Lieferung listet sie für dich zum Ansehen auf.

Ein Intent kann in einer anderen Mission weitergehen: Öffne eine und nenne seine Nummer, etwa #12. Von da an ist er dort, und die Mission, aus der er kommt, sagt, wohin er gegangen ist.

## Sag Ja

Ein Klick nimmt die ganze Karte an und speichert sie als Spec. Einzeln annehmen musst du nichts.

- **Jetzt bauen**: Der Agent baut sie in diesem Gespräch, mit dir.
- **Allein bauen lassen**: Sie kommt auf ein Rail, in eine eigene Mission, und du machst mit etwas anderem weiter. Die Mission, in der du sie definiert hast, wird archiviert, und die neue tritt an ihre Stelle. Sie bleibt, wenn dort noch etwas anderes offen ist, und kommt zurück, wenn du es rückgängig machst. **Limits…** legt fest, wie viel Zeit und Geld der Agent höchstens verbrauchen darf.
- **Nur speichern**: um sie an einem anderen Tag zu bauen.

Es im Gespräch zu sagen, zählt auch: „leg los“, „lass es bauen“. Die Spec behält die Worte, mit denen du Ja gesagt hast.

**Rückgängig** nimmt dein Ja zurück, solange noch nichts gebaut ist. Siehe [live oder allein](../building/1-live-or-alone.md).

## Was Auto Check macht

Auto Check ist ein zweiter Leser. Er weiß, was du geschrieben hast, aber nicht, was dir der Agent geantwortet hat. Er liest den Intent so, wie ihn ein Agent lesen würde, der ihn allein bauen müsste, und markiert, was vage ist, was kein Kriterium abdeckt und was er raten müsste. Der Agent deiner Mission beantwortet, was dein Projekt schon beantwortet, und korrigiert den Rest; was nur du weißt, wird zu einer Frage auf der Karte. Auto Check liest höchstens zweimal, beim zweiten Mal nur, was sich geändert hat. Lässt sich der Intent nicht lesen, sagt die Karte, warum, und bietet **Erneut versuchen** an. Ist es etwas Vorübergehendes, etwa keine Verbindung, bleibt dein Ja bestehen: Es wird von selbst erneut versucht, und dann geht es weiter.

Was geklärt wurde, steht am Ende der Karte unter **Auto Check**. Würde er noch etwas ändern, wähle **Übernehmen**, **Den Agenten klären lassen** oder **Passt so**. Du kannst auch Ja sagen, solange das offen ist. Fällt so etwas erst auf, während dein Ja auf das Lesen wartet, zeigt es dir die Karte zuerst und bittet um einen zweiten Klick.

**Auto Check starten und speichern**, unter **Weitere Aktionen**, solange etwas offen ist, macht ohne dich weiter: Er übernimmt die empfohlenen Antworten, klärt, was markiert ist, und speichert die Spec. Mit dem Bauen beginnt er nicht, und er hält an, wenn etwas offen ist, das nur du beantworten kannst.

## Kleine Änderungen

Sieht der Agent, dass wenig zu tun ist, steht auf der Karte **Kleine Änderung**, und sie ist kürzer. Der Rest steht unter **Details**; dort siehst du auch, wie viele Entscheidungen der Agent für dich getroffen hat. Sie wird einmal gelesen und mit weniger Aufwand gebaut, aber mit denselben Garantien: einer eigenen Arbeitskopie, einem Nachweis für jedes Kriterium, einem unabhängigen Review und einem Pull Request. **Genauer hinsehen** behandelt sie wie jede andere.

## Ein Plan aus mehreren Specs

Bei etwas Größerem definiert der Agent den ersten Teil, den du nutzen kannst, sobald er fertig ist, und führt alles andere, was du genannt hast, unter **Was danach kommt** auf. Mit **Auch das definieren** unter dieser Liste schreibt er den Rest, und du hast einen Plan: mehrere Intents in einer Reihenfolge, angefangen mit dem, den du vor dir hast, genau so, wie du ihn gelassen hast. Diesen kannst du annehmen, ohne auf die anderen zu warten. Eine einzige Karte zeigt die Schritte des Plans, jeden mit dem, was du danach tun kannst, und was du entscheiden musst, damit es losgeht. Was spätere Schritte fragen und was der Agent entschieden hat, steht in je einer Zeile, die du öffnen kannst. Öffne einen Schritt, um ihn ganz zu lesen oder zu ändern. Was mehrere Schritte fragen, wird nur einmal gefragt.

**Den Plan bauen** nimmt ihn an und beginnt mit dem ersten Schritt, hier mit dir; die anderen folgen von selbst, einer nach dem anderen, als [Kette](../building/4-chains.md). Einer, der noch eine Antwort von dir braucht, wartet darauf, wenn er an der Reihe ist. **Allein bauen lassen** baut alle ohne dich, und **Nur speichern** speichert sie, ohne sie zu bauen.

## Specs ohne Gespräch

Auch ein über [MCP](../integrations/5-mcp-server.md) verbundener Assistent kann einen Intent vorlegen. Er wird genauso gelesen, und das Ja bleibt deines. Eine ältere Spec ohne Kriterien öffnet sich beim ersten Bauen als Intent.
