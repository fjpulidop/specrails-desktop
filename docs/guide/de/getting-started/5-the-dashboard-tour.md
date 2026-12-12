# Dich zurechtfinden

Specrails hat zwei Modi für dasselbe Projekt. Mission, wo du anfängst, ist ein Gespräch mit einem Agenten. Das Board zeigt deine Specs und die Läufe, die sie umsetzen.

## Mission oder Board

Wechsle mit **Mission** und **Board** oben in der linken Seitenleiste. Nichts geht verloren: Eine Spec, die in einer Mission entsteht, liegt auf dem Board, und ein Lauf, den du auf dem Board startest, steht im Seitenpanel der Mission. In einer neuen Installation erscheint der Umschalter mit deiner ersten Spec oder Rail; siehe [was wann erscheint](9-glossary.md#interface-level).

| | Mission | Board |
| --- | --- | --- |
| **Was du siehst** | Ein Gespräch | Listen von Specs und Rails, die sie ausführen |
| **Wie du arbeitest** | Du sagst, was du willst; der Agent erledigt es oder schlägt es vor | Du wählst Specs, legst sie auf Rails und startest sie |
| **Am besten für** | Erkunden, entscheiden, kleine Änderungen, wenn du nicht weißt, wo du anfangen sollst | Viele Specs planen, mehrere gleichzeitig ausführen |
| **Wer Läufe startet** | Der Agent, im Rahmen der Stufe, die du erlaubst, oder du | Du |

Eine gute Faustregel: Fang in Mission an. Geh zum Board, wenn du weißt, was gebaut werden soll, und mehrere Specs organisieren oder ausführen willst. Du kannst den Agenten auch vom Board aus fragen: **Cmd+Shift+A** (**Ctrl+Shift+A**) öffnet dort den Agenten-Chat.

## Mission

Wähle **Neue Mission** und schreibe im Eingabefeld, was du willst. Prüfe vor dem Senden drei Dinge:

- **Das Projekt**, an dem der Agent arbeitet, sowie das KI-Modell und den Aufwand.
- **Die Stufe**: was der Agent tun darf. Klicke sie an oder drücke **Shift+Tab**, um sie zu ändern. Eine neue Installation beginnt bei **Autonom**.

| Stufe | Der Agent kann |
| --- | --- |
| **Beobachten** | Nur lesen |
| **Bearbeiten** | Dinge anlegen und ändern, die du rückgängig machen kannst |
| **Ausführen** | Auch KI-Läufe starten, die Geld kosten |
| **Autonom** | Auch Dinge löschen und beenden |

- **Mit einem Problem beginnen**, wenn du nicht sicher bist, was du fragen sollst: Der Agent klärt zuerst den [Intent](../missions/6-intent-mode.md) mit dir.

Das **Seitenpanel** rechts öffnet die Arbeit, ohne das Gespräch zu verlassen: **Jobs**, **Specs**, **Analytics**, **Browser**, **Terminal** und **Dateien**. Es ist anfangs ausgeblendet; zeige es mit der Schaltfläche am rechten Ende der Titelleiste.

Weiter: [deine erste Mission](../missions/1-first-mission.md).

## Board

Das Board zeigt die [Specs](../specs/1-specs-and-the-backlog.md) des Projekts und seine [Rails](../pipeline/1-rails-and-jobs.md). Füge eine Spec hinzu, ziehe sie auf eine Rail und drücke Play. Die Rail baut sie in einer getrennten Kopie deines Codes, sodass mehrere Rails gleichzeitig laufen können. Wenn ein Lauf endet, bittet die Rail um dein Review.

Auf dem Board hat die rechte Seitenleiste die Seiten des Projekts: **Dashboard**, **Jobs**, **Analytics**, **Code** und **Projekteinstellungen**.

## Was beide Modi gemeinsam haben

- **Linke Seitenleiste**: der Moduswechsel, **Loops**, **Plugins** und deine Projekte mit ihren Missionen. Jede Seitenleiste ist entweder sichtbar oder ausgeblendet. Nutze die Schaltflächen an den Enden der Titelleiste; ziehe an der Kante einer Seitenleiste, um ihre Breite zu ändern.
- **Titelleiste**: **Live-Board**, **Analytics aller Projekte**, **Companion**, **Doku**, **Einstellungen** und **Offen**. Bei einem Graphite-Theme wechselt eine Sonne oder ein Mond zwischen hell und dunkel. Siehe [Suche, Posteingang und Live-Board](7-search-inbox-and-live-board.md).
- Die Schaltflächen **Zurück** und **Vor** in der Titelleiste führen zu Orten, die du besucht hast. Klicke mit der rechten Maustaste auf eine, um eine Liste zu sehen.

In der nativen App öffnen sich die Einstellungen in einem eigenen Fenster, und ebenso kann es eine [Mission](../missions/5-mission-windows.md). In Mission gilt das auch für Loops, Plugins und die Details eines Jobs.

## Die Statusleiste

Die Leiste unten bleibt leer, solange es nichts zu sagen gibt:

- **Verbindung** zeigt **Verbinde neu…** oder **Offline** nur, wenn die App ihren lokalen Server verliert.
- **Update** erscheint, wenn eine neue Version bereit ist. Siehe [Updates](../settings/5-updates.md).
- **Abonnementnutzung** zeigt den Anbieter, der seinem Abo-Limit am nächsten ist: ab 80 % bernsteinfarben, ab 90 % rot. Klicke darauf für Details.
- **App-Ressourcen** erscheint, solange Arbeit läuft: CPU, Speicher und Prozesse. In der nativen App findest du hier auch **Computer wach halten**.
- Der **Terminal-Schalter** öffnet das [Projekt-Terminal](../insights/2-the-integrated-terminal.md).

## Tastenkürzel {#shortcuts}

Drücke **?** für die vollständige Liste; ihr Suchfeld durchsucht auch diesen Leitfaden. Unter Windows und Linux nimm **Ctrl** statt **Cmd** und **Alt** statt **Option**, sofern die Tabelle nichts anderes sagt.

| Tasten | Was sie tun |
| --- | --- |
| **Cmd+K** | Suchen und Aktionen ausführen |
| **Cmd+B**, **Option+Cmd+B** | Linke oder rechte Seitenleiste ein- oder ausblenden |
| **Cmd+J** | Terminal ein- oder ausblenden |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Offen |
| **Cmd+Shift+B** | Live-Board |
| **Option+Cmd+1** bis **9** | Projekt wechseln |
| **Cmd+[**, **Cmd+]** (auch **Alt+←**, **Alt+→**) | Zurück, vor |
| **Cmd+Z** | Die letzte Änderung rückgängig machen |

In einer Mission:

| Tasten | Was sie tun |
| --- | --- |
| **Shift+Tab** | Die Stufe des Agenten ändern |
| **↑** | Deinen letzten Prompt zurückholen, aus einem leeren Eingabefeld |
| **Option+R** | Zur Laufleiste der Mission springen |
| **P**, **H** | Den Intent pausieren oder übergeben, wenn die Laufleiste den Fokus hat |
| **Option+Cmd+[**, **Option+Cmd+]** | Zwischen geteilten Bereichen wechseln |
| **Cmd+Shift+Enter** | Einen Bereich maximieren oder wiederherstellen |

Auf dem Board:

| Tasten | Was sie tun |
| --- | --- |
| **Cmd+1** bis **5** | Dashboard, Jobs, Analytics, Agenten, Code |
| **Cmd+Shift+A** | Agenten-Chat |
| **X** | Die fokussierte Spec auswählen |
| **M** | Die fokussierte Spec in einen Status oder auf eine Rail verschieben |
| **Cmd+A** | Jede Spec der Spalte auswählen |
