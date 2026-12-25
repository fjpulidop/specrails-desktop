# Das Beispielprojekt ausprobieren

Mit dem Beispielprojekt siehst du zu, wie aus einer Spec eine gelieferte Änderung wird, bevor du Specrails auf deinen eigenen Code ansetzt. Es ist ein kleines Tic-Tac-Toe-Webspiel mit drei fertigen Specs.

## Das Beispielprojekt anlegen

Solange du keine Projekte hast, erscheint **Am Beispielprojekt ausprobieren** an zwei Stellen: auf dem Willkommensbildschirm des Boards und auf der Karte **Deine Projekte und Missionen** der Tour. Wähle es. Bevor etwas passiert, sagt der Dialog, was er anlegt (ein kleines Spiel in einem eigenen Git-Repository, mit drei Specs), wo (standardmäßig `~/Specrails Samples/tic-tac-toe`; du kannst einen anderen Ordner wählen, und ein vorhandener Ordner wird nie überschrieben) und ungefähr, was das Bauen einer Spec kosten würde. Ein Dollarbetrag erscheint nur, wenn dein Anbieter nach Nutzung abrechnet; bei einem Abo steht dort, dass keine zusätzlichen Kosten entstehen, und eine lokale Engine hat keine API-Kosten.

Das Beispiel anzulegen führt nichts aus und kostet nichts. Wähle **Beispielprojekt anlegen**, und du landest auf dem Board.

## Den drei Schritten folgen

Eine kleine Leitkarte zeigt Schritt für Schritt auf das echte Board. Du kannst sie schließen; die Schaltfläche **Beispielprojekt** holt sie zurück.

1. **Die Spec.** Jede Spec sagt, was zu bauen ist und woran man erkennt, dass es fertig ist.
2. **Das Rail.** **Erste Spec bauen** startet sie auf einem Rail: Ein Agent baut sie allein, belegt jedes Akzeptanzkriterium und liefert sie. Müsste er zum Weitermachen eine seiner [Regeln](../building/2-rules-and-limits.md) brechen, hält er an und sagt, welche.
3. **Das Review.** Nichts wird von selbst gemergt. Das Beispiel hat kein Remote, deshalb wartet die fertige Änderung auf ihrem eigenen Branch auf dich, und **Mergen** in ihrer Spec holt sie herein. In einem Projekt mit Remote wartet sie als Pull Request.

Ist noch kein Anbieter installiert und angemeldet, bekommst du stattdessen **Aufgezeichneten Lauf ansehen**: eine klar gekennzeichnete Wiedergabe, die nichts ausführt und nichts kostet. Melde dich bei einem Anbieter an und wähle dann **Erneut prüfen**, um es wirklich zu bauen.

## Zu deinem eigenen Projekt wechseln

Die Leitkarte endet mit **Jetzt eigenes Projekt hinzufügen**. **Beispiel entfernen** meldet das Beispiel ab; sein Ordner bleibt auf der Festplatte, es sei denn, du entscheidest dich, ihn ebenfalls zu löschen, was sich nicht rückgängig machen lässt.

## Die Tour noch einmal sehen

Die Leitkarte des Beispiels ist von der Tour getrennt. Die Tour hat einen Teil für Mission, der beim ersten Start erscheint, und einen für das Board, der erscheint, wenn du es zum ersten Mal öffnest. Um beide noch einmal zu sehen, wähle **Tour wiederholen** in **Doku**, in der Befehlspalette (**Cmd/Ctrl+K**) oder unter **Einstellungen ▸ Darstellung**.

Weiter: [dein Projekt hinzufügen](4-adding-your-first-project.md).
