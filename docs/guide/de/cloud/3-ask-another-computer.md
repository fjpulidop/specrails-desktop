# Einen anderen Computer bauen lassen {#ask-another-computer}

Du kannst an einem Computer sitzen und die Arbeit einen anderen von deinen machen lassen: Du gibst den Auftrag am Laptop, und der Computer zu Hause baut. Er arbeitet mit seinen eigenen Agenten, und was er ausgibt, zählt dort.

## Es dort einschalten {#accept-orders}

Am Anfang nimmt kein Computer Aufträge von einem anderen an. Du schaltest es direkt an dem ein, der die Arbeit machen soll:

1. Öffne auf jenem Computer **Einstellungen ▸ Profile** und suche **Aufträge von deinen Computern und Telefonen**.
2. Schalte den Computer ein, von dem aus du Aufträge geben willst. Wurden die Buchstaben der beiden dort nie verglichen, sollst du das zuerst tun.
3. Lies, was du erlaubst, und wähle **Seine Aufträge annehmen**.

Es gilt nur in eine Richtung. Soll jeder dem anderen Aufträge geben können, schalte es auf beiden ein. Ausschalten kannst du es an derselben Stelle.

## Wählen, wo gebaut wird {#where}

**Auf einem Rail starten…** bei einer Spec und **Starten…** bei einer Kette haben eine Liste namens **Wo**: **Dieser Computer** und die anderen. Wähle einen anderen, und Specrails fragt ihn, was er hat. Du siehst, was dort fehlt, welche Agenten und Modelle er nutzen kann und wie viele Specs dort schon auf Rails laufen. Wähle dann **Auf … starten**, mit dem Namen jenes Computers.

Dort wird eine Spec immer [allein gebaut, auf einem Rail](../building/1-live-or-alone.md), mit ihren Regeln. Du verfolgst sie von hier aus.

## Welche Aufträge du geben kannst {#what-you-can-ask}

- **Für eine Spec**: sie bauen, sie stoppen, die Änderung eines Kriteriums annehmen oder ablehnen, sie liefern oder sie verwerfen. Von einem Computer aus verwirfst du sie, sobald sie gestoppt ist; vom Telefon aus auch, während sie gebaut wird, dann wird sie vorher gestoppt.
- **Für eine Kette**: sie starten oder anhalten.
- **Für eine Mission**: ihrem Agenten schreiben, seine Fragen beantworten oder ihn unterbrechen.

Du gibst den Auftrag dort, wo du die Sache siehst: im Panel der Spec, auf der Karte der Kette oder in der Mission. Ist die Spec, die Kette oder die Frage nicht mehr so, wie du sie gesehen hast, tut der andere Computer nichts, und du erfährst es.

## Welche Aufträge nicht gehen

Mehr als diese Liste gibt es nicht. Kein Auftrag kann mergen, eine Einstellung, eine Regel oder ein Limit ändern oder einen Befehl schicken. Aber die Einstellungen, Regeln und Limits eines Projekts in einem Profil sind auf allen deinen Computern gleich: Änderst du hier etwas daran, ändert es sich auch dort. Fragt ein Agent, bevor er etwas außerhalb von Specrails tut, antwortest du ihm auf dem Computer, auf dem er arbeitet.

## Wenn jener Computer nicht antwortet {#no-answer}

Er muss an sein, wach und mit offenem Specrails. Das Fenster zu schließen, beendet Specrails nicht: Es läuft im Infobereich weiter. Sonst wartet dein Auftrag eine Stunde auf ihn, oder zehn Minuten, wenn er etwas stoppen sollte. Bis dahin kannst du **Abbrechen** wählen. Danach wird er nicht mehr ausgeführt, und es steht da, dass der Computer nicht da war.

**Erteilte und erhaltene Aufträge** in **Einstellungen ▸ Profile** zeigt auf beiden Computern die letzten 90 Tage: was verlangt wurde, wann, und wie es ausging. Was in einer Nachricht stand, wird dort nicht aufbewahrt.

## Gut zu wissen

- **Halte ihn wach.** Schalte dort [Computer wach halten](../insights/4-background-processes.md) ein. Ein zugeklappter Laptop kann trotzdem in den Ruhezustand gehen.
- **Er baut aus dem Remote-Repository.** Pushe zuerst, was der andere Computer haben soll.
- **Befehle.** Mit einem Start dort werden dort auch die Befehle des Projekts akzeptiert, die du hier schon akzeptiert hattest. Jeder andere hält den Start auf, bis du ihn auf jenem Computer akzeptierst.
- **Es zählen seine Limits.** Ist ein Ausgabenlimit jenes Computers aufgebraucht, startet er nichts.
- **Auch dein Telefon kann Aufträge geben**, wenn jener Computer sie annimmt. Siehe [dein Telefon über die Cloud](4-phone-and-notices.md).
