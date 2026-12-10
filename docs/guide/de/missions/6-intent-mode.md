# Intent: nenne das Problem, nicht die Lösung {#intent-mode}

**Intent** ist der Weg, wie Arbeit in Specrails beginnt. Du beschreibst das Problem und das Ergebnis, das du willst; Specrails leitet daraus die Spec ab, und du prüfst sie.

## Der Intent

Ein Intent hat sechs Teile, und keiner davon ist die Lösung:

| Teil | Was hineingehört |
| --- | --- |
| **Problem** | Was heute falsch ist, für wen und wann es wehtut |
| **Angestrebtes Ergebnis** | Was gilt, sobald es gelöst ist |
| **Woran wir es erkennen** | Zeichen, die du beobachten kannst; sie werden zu Abnahmekriterien |
| **Wen und was es betrifft** | Menschen, Bildschirme oder Systeme |
| **Rahmenbedingungen** | Grenzen, die jede Lösung einhalten muss |
| **Offene Fragen** | Was noch niemand weiß |

Nennst du eine Lösung („einen Redis-Cache hinzufügen“), behält der Intent, wofür sie gedacht ist („die API antwortet in unter 200 ms“). Deine Lösung wird zur Rahmenbedingung, wenn du sie verlangst, oder zur offenen Frage, wenn sie nur eine Option ist.

## Woher ein Intent kommt

- **In einer Mission.** Der Agent befragt dich und zeigt eine **Intent**-Karte. Lässt sich deine Anfrage auf zwei Arten lesen, wähle mit **Damit antworten** eine aus. Beantworte jede offene Frage auf der Karte mit **Hier antworten** und sende dann alle Antworten gemeinsam mit der Schaltfläche unten. Ist er abgestimmt, steht auf der Karte **Abgestimmt**. Um diesen Schritt in einer Mission zu überspringen, sende `#noframe`; `#frame` holt ihn zurück.
- **In Add Spec.** Beschreibe das Problem und drücke **Intent und Spec schreiben**.
- **An jeder Spec.** Der Intent steht über der Beschreibung; eine Spec ohne Intent bietet **Intent hinzufügen** an.

Jeder Agent, der an der Spec arbeitet, liest zuerst den Intent.

## Erkunden oder Delegieren

Ein abgestimmter Intent bietet zwei Wege, weiterzumachen:

- **Erkunden** baut ihn gemeinsam mit einem Agenten, und die Spec entsteht aus dem, was du gebaut hast. Nutze es, wenn die Form noch unklar ist oder du sie sehen musst.
- **Delegieren** lässt den Agenten die Spec zum Prüfen schreiben, und eine Rail baut sie mit [Implement](../pipeline/1-rails-and-jobs.md). Nutze es, wenn du schon weißt, was du willst.

## Eine Intent-Sitzung starten

Wähle **Erkunden** und dann **Erkundung starten**. Specrails legt eine getrennte Kopie des Projekts auf einem eigenen Branch an, in der der Agent Code schreiben kann. Dein Hauptbranch wird nicht angefasst. Auf dem Board erscheint eine Spec mit dem Label **Im Intent**; klicke das Label, um zur Mission zurückzukehren.

Du kannst auch eine Spec erkunden, die es schon gibt: Wähle in ihrem Menü **Mit dem Agenten erkunden**. Wird sie geliefert, wird die Spec aus dem Gebauten neu geschrieben, und ihr ursprünglicher Text bleibt als Kommentar erhalten.

## Die Kontrolle behalten, während du baust

Eine Leiste über dem Nachrichtenfeld zeigt den Zustand des Intents. Öffne sie, um den Branch, die geänderten Dateien und die bisherigen echten Kosten zu sehen.

- **Änderungen ansehen** listet jede geänderte Datei.
- **Intent pausieren** stoppt den Agenten und behält alles. **Intent fortsetzen** macht weiter, auch nach einem Neustart der App.
- **Verwerfen** löscht die Kopie, ihren Branch und die dafür erstellte Spec, nachdem du bestätigt hast. Eine Spec, die es schon vorher gab, kehrt zu ihrem alten Stand zurück.
- **Jederzeit schreiben**, um den Agenten zu unterbrechen und umzulenken.
- **Vorschau** öffnet deine App, wenn der Agent sie gestartet hat. Bitte ihn, die App zu starten, wenn er es nicht angeboten hat.

Fehlt die Kopie des Intents, sagt die Leiste, dass er geprüft werden muss. **Diesen Intent schließen** verlässt Intent und behält seinen Branch.

Eine Mission hat jeweils einen Intent. Außerhalb von Intent schreibt der Agent in einer Mission nicht in deinen Code.

## Über mehrere Repositorys arbeiten

Ein Intent kann mehrere Repositorys ändern. Die Karte nennt sie, und der Agent kann ein weiteres hinzufügen, wenn er eines braucht. Jedes Repository bekommt seine eigene Kopie, alle auf demselben Branch-Namen, und beim Übergeben seinen eigenen Pull Request. Hängt eines von einem anderen ab, hält Specrails die Reihenfolge fest, in der sie zusammengeführt werden.

Siehe [ein Projekt, mehrere Repositorys](../getting-started/6-multiple-repositories.md).

## Übergeben {#intent-hand-off}

Bist du mit dem Ergebnis zufrieden, drücke **Übergeben**. Das geht, sobald sich mindestens eine Datei geändert hat. Die Karte **Mach aus diesem Intent einen geprüften PR** öffnet sich mit schon gewählter Rail, Engine und Modell; mit **Vorgehen ändern** wählst du andere. Drücke **Starten** oder **Noch nicht**, um zurückzugehen.

Die Rail dann:

1. Schreibt die Spec aus dem, was du gebaut hast.
2. Führt die Prüfungen des Projekts aus.
3. Prüft die Änderung und korrigiert, was die Prüfungen oder der Reviewer gemeldet haben.
4. Legt die fertige Spec ab und bereitet die Lieferung vor.

Das Ergebnis erscheint in der Mission als Lieferung zum [Prüfen](3-review-and-delivery.md). Bei mehreren Repositorys gibt es für jedes eine Übergabe und einen Pull Request.

Hält sie vor der Lieferung an, ist deine Arbeit sicher. Nutze **Zurück zum Intent**, um mit dem Agenten weiterzumachen, der erfährt, was schiefgelaufen ist, oder **Neu starten**, um es noch einmal zu versuchen. Der Lauf kann dir auch [etwas fragen](3-review-and-delivery.md#run-questions), zum Beispiel, ob eine Änderung bleiben soll, um die niemand gebeten hat.

## Prüfungen vor dem Review {#checks}

Die Änderung geht erst an den Reviewer, wenn die Prüfungen bestehen. Specrails führt die Befehle unter **Projekteinstellungen ▸ Verifikationsbefehle** aus oder, wenn es keine gibt, die Prüfungen, die es im Repository findet, plus die, die die Änderung selbst vorschlägt.

Kann eine Prüfung auf diesem Computer nicht laufen (ein Tool fehlt oder eine private Registry verweigert den Zugriff), hält der Lauf an oder fragt dich, was zu tun ist. Führt deine CI diese Prüfung aus, öffne vor dem Start **Vorgehen ändern** und schalte **Verifikation der CI überlassen, wenn eine Prüfung hier nicht laufen kann** ein. Der Lauf geht dann weiter, das Paket und der Pull Request sagen, dass **Lokal nicht verifiziert** wurde, und du solltest die CI prüfen, bevor du mergst. Prüfungen, die laufen können, müssen weiterhin bestehen.

## Jira

Ein Intent wird nie an Jira gesendet, und solange du erkundest, erreicht nichts Jira. In einem Projekt, das mit [Jira](../integrations/3-jira-integration.md) verbunden ist, wird der Vorgang angelegt, wenn die Lieferung im Review ankommt.

## Wenn du nicht starten kannst

Ist **Erkundung starten** deaktiviert, sagt die Karte, was fehlt. Aktualisiere Specrails Core unter **Einstellungen ▸ Updates**, wenn sie eine neuere Version verlangt.
