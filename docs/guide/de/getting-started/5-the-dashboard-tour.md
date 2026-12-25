# Dich zurechtfinden

Specrails hat zwei Modi für dasselbe Projekt. Mission, wo du anfängst, ist ein Gespräch mit einem Agenten. Das Board zeigt deine Specs und die Rails, die sie bauen.

## Mission oder Board

Wechsle mit **Mission** und **Board** oben in der linken Seitenleiste. Nichts geht verloren: Eine Spec, die in einer Mission gespeichert wird, liegt auf dem Board, und eine Spec, die du vom Board aus startest, öffnet ihr eigenes Gespräch. In einer neuen Installation erscheint der Umschalter mit deiner ersten Spec; siehe [was wann erscheint](8-glossary.md#interface-level).

| | Mission | Board |
| --- | --- | --- |
| **Was du siehst** | Ein Gespräch | Deine Specs und die Rails, die sie bauen |
| **Wie du arbeitest** | Du sagst, was du willst; der Agent legt es mit dir fest und baut es | Du überblickst alle Specs auf einmal, startest sie, verkettest sie und verfolgst sie |
| **Am besten für** | Erkunden, entscheiden, mit dem Agenten bauen | Alles sehen, mehrere Specs gleichzeitig bauen lassen |

Eine gute Faustregel: Fang in Mission an. Geh zum Board, um zu sehen, wo jede Spec steht.

## Mission

Wähle **Neue Mission**, wähle das Projekt, das KI-Modell und den Aufwand und schreib, was du willst. Siehe [deine erste Mission](../missions/1-first-mission.md).

Das **Seitenpanel** rechts öffnet die Arbeit, ohne das Gespräch zu verlassen: **Rails**, **Specs**, **Analysen**, **Browser**, **Terminal** und **Dateien**. Es ist anfangs ausgeblendet; zeige es mit der Schaltfläche am rechten Ende der Titelleiste.

## Board

Das Board zeigt die [Specs](../specs/1-specs-and-the-board.md) des Projekts, jede Karte mit dem Zustand ihrer Spec. Daneben listen die [Rails](../building/1-live-or-alone.md#rails-list) die Specs, die der Agent allein baut, mit den [Ketten](../building/4-chains.md) darüber. **Neue Spec** öffnet eine neue Mission: Jede Spec entsteht aus einem Gespräch.

Die rechte Seitenleiste hat die Seiten des Projekts: **Board**, **Analysen**, **Code** und **Projekteinstellungen**.

## Was beide Modi gemeinsam haben

- **Linke Seitenleiste**: der Moduswechsel, **Plugins** und deine Projekte mit ihren Missionen. Jede Seitenleiste ist entweder sichtbar oder ausgeblendet. Nutze die Schaltflächen an den Enden der Titelleiste; ziehe an der Kante einer Seitenleiste, um ihre Breite zu ändern.
- **Titelleiste**: **Analysen aller Projekte**, **Companion**, **Doku**, **Einstellungen** und die [Liste „Offen“](7-the-inbox.md). Bei einem Graphite-Design wechselt eine Sonne oder ein Mond zwischen hell und dunkel.
- **Profile**, links in der Titelleiste, bestimmt, welche Projekte du siehst: die, die nur auf diesem Computer sind, oder die eines [Cloud-Profils](../cloud/1-profiles.md).
- Die Schaltflächen **Zurück** und **Vor** in der Titelleiste führen zu Orten, die du besucht hast. Klicke mit der rechten Maustaste auf eine, um eine Liste zu sehen.

In der nativen App öffnen sich die Einstellungen in einem eigenen Fenster, und ebenso kann es eine [Mission](../missions/5-mission-windows.md).

## Suchen und handeln mit ⌘K

Drücke **Cmd+K** (**Ctrl+K** unter Windows und Linux). Bei leerem Feld listet **Weitermachen** deine letzten Missionen; **Cmd/Ctrl+1** bis **6** öffnet eine direkt. Tippe, um Missionen, Projekte und Specs zu durchsuchen, oder beginne mit einem Präfix, um nur eine Quelle zu durchsuchen:

| Präfix | Durchsucht |
| --- | --- |
| `#` | Specs des geöffneten Projekts; `#12` findet Spec 12 |
| `@` | Missionen, nach Titel und Gesprächsinhalt |
| `/` | Desktop- und Projekteinstellungen, direkt am richtigen Block geöffnet |
| `f:` | Dateien des geöffneten Projekts |
| `?` | Seiten und Überschriften dieses Leitfadens |
| `>` | Aktionen |

Die Suche ignoriert Groß- und Kleinschreibung und Akzente. Aktionen erscheinen nur dort, wo sie funktionieren, und jede zeigt ihr Tastenkürzel.

## Die Statusleiste

Die Leiste unten bleibt leer, solange es nichts zu sagen gibt:

- **Verbindung** zeigt **Verbinde neu…** oder **Offline** nur, wenn die App ihren lokalen Server verliert.
- **Update** erscheint, wenn eine neue Version bereit ist. Siehe [Updates](../settings/5-updates.md).
- **Plannutzung** zeigt den Anbieter, der seinem Abo-Limit am nächsten ist: ab 80 % bernsteinfarben, ab 90 % rot. Klicke darauf für Details.
- **App-Ressourcen** erscheint, solange Arbeit läuft: CPU, Speicher und Prozesse. In der nativen App findest du hier auch **Computer wach halten**.
- Der **Terminal-Schalter** öffnet das [Projekt-Terminal](../insights/2-the-integrated-terminal.md).

## Tastenkürzel {#shortcuts}

Drücke **?** für die vollständige Liste; ihr Suchfeld durchsucht auch diesen Leitfaden. Unter Windows und Linux nimm **Ctrl** statt **Cmd** und **Alt** statt **Option**, sofern die Tabelle nichts anderes sagt.

| Tasten | Was sie tun |
| --- | --- |
| **Cmd+K** | Suchen und Aktionen ausführen |
| **Cmd+B**, **Option+Cmd+B** | Linke oder rechte Seitenleiste ein- oder ausblenden |
| **Cmd+J** | Terminal ein- oder ausblenden |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Liste „Offen“ |
| **Option+Cmd+1** bis **9** | Projekt wechseln |
| **Cmd+[**, **Cmd+]** (auch **Alt+←**, **Alt+→**) | Zurück, vor |
| **Cmd+Z** | Die letzte Änderung rückgängig machen |

In einer Mission:

| Tasten | Was sie tun |
| --- | --- |
| **↑** | Eine Nachricht in der Warteschlange bearbeiten, aus einem leeren Nachrichtenfeld |
| **/**, **@** | Befehle, Erwähnungen |
| **Esc** | Den Zug des Agenten unterbrechen |
| **Option+Cmd+[**, **Option+Cmd+]** | Zwischen geteilten Bereichen wechseln |
| **Cmd+Shift+Enter** | Einen Bereich maximieren oder wiederherstellen |

Auf dem Board:

| Tasten | Was sie tun |
| --- | --- |
| **J**, **K** | Nächste, vorherige Spec |
| **X** | Die fokussierte Spec auswählen |
| **M** | Die fokussierte Spec verschieben |
| **Cmd+A** | Jede Spec der Spalte auswählen |
