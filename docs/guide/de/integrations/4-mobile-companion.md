# Der mobile Companion {#mobile-companion}

Specrails Companion ist die Smartphone- und Tablet-App zu deinem Specrails Desktop. Damit entscheidest du über Lieferungen, beantwortest, was dich braucht, verfolgst und steuerst Missionen, während der Agent schreibt, rettest Ausführungen und startest die nächste Arbeit. Sie ist eine Fernbedienung für deinen eigenen Desktop: Die Arbeit läuft weiter auf deinem Computer.

## Bevor du anfängst

- **Nutze den neuesten Specrails Desktop.** Die App braucht einen aktuellen Desktop. Bei einem älteren zeigt sie **Specrails Desktop aktualisieren**: Aktualisiere Desktop (**Einstellungen ▸ Updates**) und prüfe es dann erneut.
- **Öffne die App.** Rufe auf dem Smartphone specrails.dev/companion-app auf und füge sie deinem Home-Bildschirm hinzu.
- **Nur mal schauen?** Öffne die Demo. Sie hat Beispieldaten und alle Bildschirme, aber ihre Aktionen melden nur, dass die Demo zum Anschauen ist.

## Das Smartphone koppeln

Das Koppeln läuft über zwei QR-Codes, du tippst also nichts ein:

1. Öffne in Desktop **Einstellungen ▸ Mobil**, schalte den Zugriff ein und wähle **Web-Companion koppeln**. Ein QR-Code erscheint.
2. Wähle in der App **Mit Desktop verbinden** und scanne ihn.
3. Das Smartphone zeigt einen zweiten QR-Code. Halte ihn vor die Kamera des Mac, und Desktop bestätigt die Kopplung.

Du kannst ein Smartphone mit mehreren Desktops koppeln, etwa dem Mac im Büro und dem zu Hause. In der App listet **Einstellungen ▸ Gekoppelte Desktops** sie auf, und über den Titel auf der Startseite wechselst du zwischen ihnen.

## Dich in der App zurechtfinden

- **Das Menü.** Tippe auf den runden Knopf oben links oder wische auf dem ersten Bildschirm nach rechts. Es enthält **Braucht dich**, deine **Projekte**, deine Missionen unter **Zuletzt** und **Alle anzeigen**. Unten liegen **Einstellungen**, **Suchen** und **Neue Mission**.
- **Suchen.** **Suchen** im Menü findet Missionen (Titel und Nachrichten), Specs, Ausführungen, Dateien und Projekte, nach Art gruppiert.
- **Zurück und Vorwärts.** Wische nach rechts, um zurückzugehen, und nach links, um vorwärtszugehen, wie in einem Browser. Während du wischst, erscheint darunter der Bildschirm, zu dem du wechselst.
- **Startseite.** **Woran arbeiten wir?** Wähle darunter ein Projekt und ein Modell, beschreibe die Mission und sende sie ab. Darüber listet die Karte **Braucht dich** offene Entscheidungen: Fragen von Agenten und fertige Reviews.

## Was du vom Smartphone aus tun kannst

### Startseite

**Nach einem Neustart von Desktop.** Hat Desktop neu gestartet, während Arbeit lief, sagt eine Karte, was unterbrochen wurde. **Missionen fortsetzen** zeigt zuerst die Kosten; **Schließen** lässt sie, wie sie sind. Eine unterbrochene Ausführung öffnet sich auf ihrem eigenen Bildschirm.

### Missionen

In einer Mission kannst du:

- die Antwort lesen, während der Agent sie schreibt;
- eine Nachricht schicken, während er arbeitet: Sie wartet unter **Für den nächsten Zug eingereiht**, wo du sie bearbeiten, **Jetzt steuern** oder entfernen kannst;
- mit **+** ein Foto oder eine Datei anhängen;
- über ihre Karten entscheiden: die Spec erstellen, zuweisen, in Intent oder auf einem Rail bauen oder die CI des PR reparieren;
- die Apps sehen, die der Agent gestartet hat, mit der Adresse, unter der du sie in deinem Netz öffnest;
- nach einem Nutzungslimit weitermachen oder ihren Intent pausieren oder übergeben.

Unter jeder Antwort des Agenten stehen **Kopieren** und **Ab hier abzweigen**. Eine Abzweigung ist eine neue Mission mit dem Gespräch bis zu dieser Stelle. Sie öffnet sich sofort, und dort, wo der kopierte Verlauf endet, verweist eine Zeile **Erstellt aus** auf die ursprüngliche Mission. Das Menü **…** der Mission bietet **In eine neue Mission abzweigen**, **Umbenennen**, **Zu Favoriten hinzufügen**, **Archivieren** und **In den Papierkorb** (mit **Rückgängig**). Die Favoriten sind dieselben wie in Desktop.

### Board und Rails

Die Leiste unten in einer Mission wechselt zwischen Chat, **Board** und **Analysen**. **Board** hat zwei Tabs, **Specs** und **Rails**.

- **Specs.** Erstelle Specs (schnell, erkundend oder geschrieben), bearbeite sie, hänge ein Foto an, verschiebe sie auf ein Rail oder lösche sie. Eine Spec zeigt ihren vollständigen Text und ihre Akzeptanzkriterien.
- **Notizen für den nächsten Start.** Mit **Notiz hinzufügen** sagst du dem Agenten in einer Spec, was er beim nächsten Lauf dieser Spec ändern soll. Du kannst eine Notiz zurückstellen und später **Wieder verwenden**.
- **Rails.** Jedes Rail zeigt seinen Loop, seine Engine und seine Specs, mit **Starten** und Abbrechen. Sind zwei oder mehr bereit, startet **Alle N Rails starten** sie gemeinsam. Zuerst siehst du die Kostenprognose von Desktop.

### Ausführungen

Eine Ausführung öffnet sich mit ihrem Ergebnis: wo sie anhielt und warum. Darunter stehen die Wege zur Rettung, die Desktop anbietet; der empfohlene steht oben, mit dem, was er tun wird. Zum Beispiel:

- **Fortsetzen** macht beim fehlgeschlagenen Schritt mit derselben Spec weiter.
- **Mit einer Anweisung fortsetzen** tut dasselbe, mit deinen Worten für den Agenten.
- **Weiter zum Review** schickt die Arbeit sofort zur Prüfung.
- **Neu beginnen** führt sie noch einmal von vorn aus.
- Hat der Anbieter sein Nutzungslimit erreicht, kannst du mit einem anderen Anbieter weitermachen.

Solange eine Ausführung läuft, schickt ihr **Dem Agenten sagen** eine Notiz. Er liest sie in seinem nächsten Zug, ohne die Ausführung anzuhalten. Du kannst sie auch pausieren und fortsetzen. Darunter stehen Kosten, Dauer, Modell und Schritte, mit einer **Übersicht** und dem vollständigen **Protokoll**.

### Was dich braucht und Lieferungen

- **Braucht dich** gruppiert nach Projekt alles, was auf dich wartet. In einer Zeile kannst du eine Frage beantworten, Änderungen prüfen, einen Entwurfs-Pull-Request erstellen, genehmigen oder ablehnen. Du kannst eine Zeile zurückstellen oder als erledigt markieren; Desktop sieht dasselbe. **Optionen ansehen** listet alles, was Desktop für diese Zeile anbietet.
- **Das Review einer Lieferung** zeigt, was sich geändert hat, wie es geprüft wurde, worauf du achten solltest, die Merge-Vorschau, die CI und den Diff jeder geänderten Datei. Dann erstellst du den Pull Request, mergst, forderst mit einer Notiz Änderungen an, reparierst die CI oder verwirfst sie.

### Projektoptionen

Das Menü **…** eines Projekts öffnet **Lieferungen**, **Ausführungen** (den Verlauf), die Projekteinstellungen, **Code** (die Dateien des Projekts) und **Papierkorb**. Der **Papierkorb** bewahrt gelöschte Missionen und Specs auf; **Wiederherstellen** holt eine zurück. Endgültig löschen geht nur in Desktop. Im selben Menü pausierst du die Warteschlange des Projekts oder setzt sie fort.

**Analysen** zeigt die KI-Ausgaben und ihren Trend, Ausführungen, Tokens, den Durchschnitt pro Ausführung und die Fehlerquote, für 7, 30 oder 90 Tage und pro Anbieter.

### Tablets

Auf einem breiten Bildschirm zeigen Missionen die Liste neben dem Gespräch, und zwei Missionen nebeneinander. Lieferungen zeigen die Dateien neben dem geöffneten Diff. Mit Tastatur sendet **⌘↵**, **Esc** geht zurück und **⌘1–3** wechselt den Bereich.

## Berechtigungen

Das Smartphone folgt denselben Regeln wie der MCP-Server von Desktop. **Einstellungen ▸ MCP** in Desktop legt fest, was es darf: Änderungen vornehmen, Geld für KI-Ausführungen ausgeben oder Schritte ausführen, die sich nicht rückgängig machen lassen. Eine abgeschaltete Aktion sagt das auf dem Smartphone.

Ein Schritt, der Geld kostet, zeigt zuerst die Kosten. Ein Schritt, der sich nicht rückgängig machen lässt, zeigt genau, was er tun wird, und wartet auf dein **Ja**.

In **Einstellungen ▸ Mobil** in Desktop kannst du ein gekoppeltes Gerät auf einige Projekte beschränken. Dieses Gerät behält Specs, Rails, Ausführungen, „Braucht dich“ und Lieferungen dieser Projekte. Missionen brauchen Zugriff auf alle Projekte.

## Unterwegs, außerhalb deines WLANs

Das Smartphone spricht direkt mit deinem Mac, über eine verschlüsselte Verbindung; nichts läuft über einen Cloud-Dienst. Im selben WLAN funktioniert es einfach.

Unterwegs bringst du beide Geräte ins selbe private Netz, zum Beispiel mit **Tailscale**: Installiere es auf dem Mac und dem Smartphone und melde dich mit demselben Konto an. Dann erreicht die App deinen Mac, als wärst du zu Hause.

## Wenn etwas nicht klappt

- **Koppeln oder Wiederverbinden klappt nicht.** Prüfe, ob beide Geräte im selben WLAN oder im selben privaten Netz sind und ob das Netz die Geräte nicht voneinander abschottet. Stelle sicher, dass Desktop läuft und **Einstellungen ▸ Mobil** den Zugriff als eingeschaltet zeigt. Öffne dann den Kopplungsbildschirm erneut, um einen frischen QR-Code zu bekommen.
- **Die App zeigt Specrails Desktop aktualisieren.** Aktualisiere Desktop auf deinem Computer und prüfe es dann erneut.
- **Eine Aktion meldet, dass sie abgeschaltet ist.** Schalte sie in **Einstellungen ▸ MCP** in Desktop ein.
- **Ein Projekt fehlt.** Das Gerät ist vielleicht in **Einstellungen ▸ Mobil** in Desktop auf einige Projekte beschränkt.

## Gut zu wissen

- **Nur lokale Benachrichtigungen.** Solange die App offen ist, meldet das Smartphone, wenn ein Rail oder Loop fertig ist und wenn dich etwas braucht. Geschlossen empfängt es nichts.
- **Lass Desktop laufen.** Die App spricht mit einem laufenden Desktop. Schläft dein Mac oder wird Desktop beendet, pausieren die Live-Updates, bis er wieder da ist.
- **Auf dem Smartphone läuft nichts.** Repositories, Anbieter-Sitzungen und Ausführungen bleiben auf deinem Computer.
