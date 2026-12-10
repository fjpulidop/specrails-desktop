# Einen Loop wählen und seiner Rail folgen

Eine Rail ist die Spur, auf der Specs gebaut werden. Ihr Loop ist der Ablauf, dem sie folgt, und jeder Start ist ein Lauf. Eine Mission kann Rails für dich starten; auf dem Board startest du sie selbst.

## Eine Rail starten

1. Ziehe eine Spec auf eine Rail oder drücke `M` auf einer fokussierten Karte und wähle die Rail.
2. Prüfe Engine, Modell und Loop. Hat das Projekt mehrere Repositorys, prüfe auch sie.
3. Drücke **Starten**.

In einem Git-Repository arbeitet jeder Lauf in seiner eigenen isolierten Kopie, sodass mehrere Rails gleichzeitig laufen können, ohne deinen Ordner anzufassen. In einem Ordner ohne Git arbeitet der Lauf direkt an deinen Dateien, und es gibt keinen Pull Request.

Specs auf derselben Rail werden zusammen in einem Lauf gebaut. Lege unabhängige Specs auf getrennte Rails. **Rail hinzufügen** erstellt eine weitere, und **Alle starten** startet nach deiner Bestätigung jede bereite Rail.

## Was eine Rail ausführt {#rail-loops}

Der Loop, den du für eine Spec wählst, ist **Implement**:

1. Ein Architekt plant die Änderung.
2. Ein Entwickler baut sie.
3. Specrails führt die Prüfungen deines Projekts aus.
4. Ein Prüfer vergleicht das Ergebnis mit der Spec.

Finden die Prüfungen oder der Prüfer ein Problem, korrigiert ein Fixer es, und sie schauen noch einmal hin. Besteht alles, wird die Arbeit zu einer [Lieferung](../missions/3-review-and-delivery.md), über die du entscheidest.

Die Auswahl listet auch deine eigenen Loops, darunter die aus der [Vorlagengalerie](5-the-loop-builder.md). Hat die Spec eine [Triage](../specs/1-specs-and-the-backlog.md#triage) und du hast keinen Loop gewählt, startet die Rail mit dem empfohlenen.

Drei weitere Loops gehören zur App, werden aber nicht auf einer Rail gewählt:

- **PR-CI reparieren** repariert einen Pull Request. Er startet über **CI / Konflikte reparieren** an einer Lieferung, über das Angebot einer Mission oder über **Auf einem PR ausführen…** in **Loops**.
- **Auf Mobilgerät testen** öffnet deine App auf einem Gerät. Er braucht das Plugin Tapflow und startet nach einer Lieferung oder über **Loops**.
- Die [Intent-Übergabe](../missions/6-intent-mode.md#intent-hand-off) startet, wenn du **Übergeben** drückst.

## Prognose für Zeit und Kosten {#launch-forecast}

Vor dem Start zeigt die Rail, wie lange Läufe wie dieser normalerweise dauern und was sie normalerweise kosten, zum Beispiel *Üblicherweise 6–9 Min. · 2–4 $ für solche Läufe*. Sie stammt aus deinen eigenen abgeschlossenen Läufen in diesem Projekt mit derselben Engine. Bis es mindestens fünf gibt, steht dort **Noch nicht genug Verlauf**. Die Kosten erscheinen nur, wenn die Engine nach Nutzung abrechnet. Es ist eine Schätzung, keine Rechnung.

**Könnte am Budget pausieren** heißt, dass dieser Lauf eines deiner [Ausgabenlimits](../insights/1-analytics-and-cost-tracking.md#daily-budget) erreichen könnte. Ist ein Limit aufgebraucht, werden Starts abgelehnt, bis du es erhöhst oder es zurückgesetzt wird.

## Warum ein Lauf vor dem Start wartet

- **Kein freier Platz.** Die App führt nur so viele Rails gleichzeitig aus, wie dein Computer, das Projekt und der KI-Anbieter erlauben. Der Lauf sagt, worauf er wartet (ein freier Laufplatz, die CPU, Speicher oder das Kontingent des Anbieters), und startet von selbst.
- **Review-Limit.** Unter **Projekteinstellungen ▸ Budget** kannst du ein **Review-Limit** setzen: wie viele Lieferungen gleichzeitig auf dich warten dürfen. Ist es erreicht, entscheide über eine, bevor du etwas Neues startest.
- **Eine fehlgeschlagene Prüfung.** **Alle starten** prüft den freien Speicherplatz und ob deine Engines und GitHub angemeldet sind. Behebe eine fehlgeschlagene Prüfung und wähle dann **Erneut prüfen**.

## Nutzungslimits {#usage-limits}

Abos begrenzen, wie viel du in einem Zeitraum nutzen kannst. Erreicht ein Lauf dieses Limit, pausiert er, statt fehlzuschlagen, und macht von selbst weiter, wenn das Limit zurückgesetzt wird. Du kannst auch wählen:

- **Jetzt fortsetzen**.
- **Nicht von selbst fortsetzen**, um ihn pausiert zu lassen.
- **Jetzt fortsetzen mit** einem anderen Anbieter, wenn der Lauf es zulässt. Die bisherige Arbeit bleibt erhalten.

In einer Mission wählst du, ob es beim Zurücksetzen des Limits oder jetzt mit einem anderen Anbieter weitergeht.

## Pausieren oder stoppen

Auf einer laufenden Rail wartet **Pausieren**, bis der aktuelle Schritt fertig ist, und **Fortsetzen** macht mit demselben Lauf weiter. **Stoppen** beendet ihn; du kannst ihn später trotzdem [fortsetzen](2-the-job-detail-view.md). Läufe, die nicht pausieren können, zeigen nur **Stoppen**.

## Auf einem Integrationsbranch arbeiten {#integration-branch}

Der Integrationsbranch ist der Ort, an dem deine Arbeit zusammenkommt, zum Beispiel `staging`. Neue Arbeit zweigt von ihm ab, und **Lokal integrieren** führt in ihn zusammen. Lege ihn unter **Projekteinstellungen ▸ Branch** fest. Bleibt er leer, ist es der Standardbranch des Repositorys.

Jedes Repository kann einen eigenen haben: **Projekteinstellungen ▸ Allgemein**, dann **Bearbeiten** am Repository. Dort kannst du auch **Nach lokaler Integration pushen** einschalten, das den Branch nach jeder lokalen Integration zusätzlich nach `origin` pusht. Es pusht nie mit Force: Wird der Push abgelehnt, sagt die Lieferung das, und deine Arbeit bleibt auf diesem Computer.
