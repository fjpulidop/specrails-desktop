# Der mobile Companion {#mobile-companion}

Specrails Companion ist die Smartphone- und Tablet-App zu deinem Specrails Desktop. Damit verfolgst und steuerst du Missionen, legst Specs fest und speicherst sie, baust sie live oder startest sie auf einem Rail, beantwortest, was dich braucht, und behältst deine Ausgaben im Blick. Sie ist eine Fernbedienung für deinen eigenen Desktop: Die Arbeit läuft weiter auf deinem Computer.

Auf dieser Seite geht es darum, die App mit einem Computer zu koppeln. Du kannst dich auch [über die Cloud anmelden](../cloud/4-phone-and-notices.md): Es gibt nichts zu koppeln, die App liest deine Projekte auch dann, wenn alle Computer aus sind, und sagt dir, was dich braucht, selbst wenn sie geschlossen ist.

## Bevor du anfängst

- **Nutze den neuesten Specrails Desktop.** Die App braucht einen aktuellen Desktop. Bei einem älteren zeigt sie **Specrails Desktop aktualisieren**: Aktualisiere Desktop (**Einstellungen ▸ Updates**) und prüfe es dann erneut.
- **Öffne die App.** Rufe auf dem Smartphone specrails.dev/companion-app auf und füge sie deinem Home-Bildschirm hinzu.
- **Nur mal schauen?** Öffne die Demo. Sie hat Beispieldaten und alle Bildschirme, aber ihre Aktionen melden nur, dass die Demo zum Anschauen ist.

## Das Smartphone koppeln

Das Koppeln läuft über zwei QR-Codes, du tippst also nichts ein:

1. Wähle in Desktop in der Titelleiste **Companion** (es öffnet **Einstellungen ▸ Mobil**). Schalte den mobilen Zugriff mit **Einschalten** ein und wähle **Web-Companion koppeln**. Ein QR-Code erscheint.
2. Wähle in der App auf deinem Smartphone **Mit Desktop verbinden** und scanne ihn. Danach zeigt das Smartphone einen eigenen QR-Code.
3. Drücke in Desktop **Code des Smartphones scannen** und halte das Smartphone vor die Kamera deines Computers. Desktop zeigt **✓ Gekoppelt**.

Wenn eine Kamera nicht funktioniert, kopple stattdessen mit einem Code. Wähle auf Desktop **Stattdessen mit einem Code koppeln**: Ein 8-stelliger Code erscheint, drei Minuten und nur einmal gültig. Wähle auf dem Smartphone **Mit einem Code koppeln** und gib ihn ein. Beide Bildschirme zeigen dann dieselbe 4-stellige Zahl: Prüfe, dass sie übereinstimmen, und drücke auf Desktop **Koppeln**. Wenn die Zahl auf Desktop nicht die deines Smartphones ist, drücke **Ablehnen**. Erlaube unter Windows Specrails in privaten Netzwerken, wenn die Firewall fragt.

Du kannst ein Smartphone mit mehreren Desktops koppeln, etwa dem Mac im Büro und dem zu Hause. In der App listet **Einstellungen ▸ Gekoppelte Desktops** sie auf, und über den Titel auf der Startseite wechselst du zwischen ihnen.

## Dich in der App zurechtfinden

- **Das Menü.** Tippe auf den runden Knopf oben links oder wische auf dem ersten Bildschirm nach rechts. Es enthält **Braucht dich**, deine **Projekte**, deine Missionen unter **Zuletzt** und **Alle anzeigen**. Unten liegen **Einstellungen**, **Suchen** und **Neue Mission**.
- **Suchen.** **Suchen** im Menü findet Missionen (Titel und Nachrichten), Specs, Dateien und Projekte, nach Art gruppiert.
- **Zurück und Vorwärts.** Wische nach rechts, um zurückzugehen, und nach links, um vorwärtszugehen, wie in einem Browser. Während du wischst, erscheint darunter der Bildschirm, zu dem du wechselst.
- **Startseite.** **Woran arbeiten wir?** Wähle darunter ein Projekt und ein Modell, beschreibe die Mission und sende sie ab. Darüber listet die Karte **Braucht dich**, was auf dich wartet.

## Was du vom Smartphone aus tun kannst

### Missionen

In einer Mission kannst du:

- die Antwort lesen, während der Agent sie schreibt, und sehen, was er gerade tut: Über dem Nachrichtenfeld ist die erste Pille die Spec der Mission (wo sie steht und was noch fehlt), andere öffnen ihren Plan und ihre Agenten;
- eine Nachricht schicken, während er arbeitet: Sie wartet unter **Für den nächsten Zug eingereiht**, wo du sie bearbeiten, **Jetzt steuern** oder entfernen kannst. Ohne Verbindung geht sie von selbst raus, sobald die Verbindung wieder da ist;
- mit **+** ein Foto oder eine Datei anhängen;
- die Apps sehen, die der Agent gestartet hat, mit der Adresse, unter der du sie in deinem Netz öffnest.

Unter jeder Antwort des Agenten stehen **Kopieren** und **Ab hier abzweigen**. Eine Abzweigung ist eine neue Mission mit dem Gespräch bis zu dieser Stelle. Das Menü **…** der Mission bietet **In eine neue Mission abzweigen**, **Umbenennen**, **Zu Favoriten hinzufügen**, **Archivieren** und **In den Papierkorb** (mit **Rückgängig**). Die Favoriten sind dieselben wie in Desktop.

### Eine Spec

Der Spec-Bildschirm öffnet sich über die Pille im Chat, vom Board oder von den Rails aus. Er kann, was das Spec-Panel in Desktop kann:

- **Solange sie ein Intent ist**: ihn lesen, beantworten, was bei dir liegt, ändern, was du willst, und einmal Ja sagen: **Jetzt bauen**, **Allein bauen lassen** oder **Nur speichern**. Text, der einen Pfad deines Computers enthält, lässt sich auf dem Smartphone nicht bearbeiten: Ändere ihn in Desktop.
- **Gespeichert**: sie jetzt bauen oder mit ihrem Limit allein bauen lassen.
- **Wird gebaut**: jedes Kriterium mit seinem Nachweis, was vor der Lieferung noch fehlt, die letzte Verifizierung, das Review, Entscheidungen, Regeln und was die Aufsicht getan hat. Alles, was auf dich wartet, ist eine Karte mit ihrer Entscheidung.
- **Geliefert**: ob GitHub ihren Pull Request jetzt hineinlässt, unten am Bildschirm fixiert, während die Spec darüber scrollt, mit **Mergen**; wenn ihr Agent es in Ordnung bringen kann, **Konflikte lösen**, **Prüfungen beheben** oder **Aktualisieren**. Siehe [Mergen](../building/3-verification-review-and-delivery.md#merging).

Die Regeln unter **Der Rechner** und **Was nur ein Mensch hat** werden auf dem Smartphone angezeigt, aber in Desktop geändert.

### Board, Rails und Ketten

Die Leiste unten in einer Mission wechselt zwischen Chat, **Board** und **Analytics**. Auf dem **Board** zeigt jede Karte den Zustand ihrer Spec. **Rails** listet die Specs, die der Agent allein baut, mit Zeit und Ausgaben gemessen an ihrem Limit, und zeigt, worauf die pausierten warten. Darüber erscheinen die Ketten: Starte eine und lege dabei fest, wer ihre Specs baut und welches Limit für alle gilt, halte sie mit **Anhalten** an, starte sie mit **Erneut starten** neu und merge sie mit **Mergen**, sobald sie fertig ist. Ordnen, Umbenennen und Auflösen einer Kette geschieht in Desktop.

### Braucht dich

**Braucht dich** gruppiert nach Projekt alles, was auf dich wartet, wie die [Liste „Offen“](../getting-started/7-the-inbox.md) in Desktop. Du kannst eine Zeile zurückstellen oder als erledigt markieren; Desktop sieht dasselbe. Warten die Specs auf deinen Rails auf eine Anmeldung, sagt die Zeile, bei welchem Dienst und auf welchem Computer. Du erledigst das dort, und sie machen von selbst weiter.

### Projektoptionen

Das Menü **…** eines Projekts öffnet seine Einstellungen, **Code** (die Dateien des Projekts) und **Papierkorb**. Der **Papierkorb** bewahrt gelöschte Missionen und Specs auf; **Wiederherstellen** holt eine zurück. Endgültig löschen geht nur in Desktop.

**Analytics** zeigt die KI-Ausgaben, ihren Trend und die Tokens, für 7, 30 oder 90 Tage und pro Anbieter.

### Tablets

Auf einem breiten Bildschirm zeigen Missionen die Liste neben dem Gespräch, und zwei Missionen nebeneinander. Mit Tastatur sendet **⌘↵**, **Esc** geht zurück und **⌘1–3** wechselt den Bereich.

### Hell oder dunkel

**Einstellungen ▸ Darstellung ▸ Theme** in der App bietet **System**, **Hell** und **Dunkel**.

## Berechtigungen

Das Smartphone folgt denselben Regeln wie der [MCP-Server](5-mcp-server.md) von Desktop. **Einstellungen ▸ MCP** in Desktop legt fest, was es darf: Änderungen vornehmen, Geld für KI-Arbeit ausgeben oder Schritte ausführen, die sich nicht rückgängig machen lassen. Eine abgeschaltete Aktion sagt das auf dem Smartphone.

Ein Schritt, der Geld kostet, zeigt zuerst die Kosten. Ein Schritt, der sich nicht rückgängig machen lässt, zeigt genau, was er tun wird, und wartet auf dein **Ja**.

In **Einstellungen ▸ Mobil** in Desktop kannst du ein gekoppeltes Gerät auf einige Projekte beschränken. Dieses Gerät behält Specs, Rails und „Braucht dich“ dieser Projekte. Missionen brauchen Zugriff auf alle Projekte.

## Unterwegs, außerhalb deines WLANs

Ein gekoppeltes Smartphone spricht direkt mit deinem Computer, über eine verschlüsselte Verbindung. Auf diesem Weg laufen deine Missionen, Specs und dein Code nie über einen Server von uns.

Nur das Koppeln mit einem Code und das erneute Verbinden nutzen einen: Smartphone und Desktop finden sich über einen kleinen Briefkasten auf specrails.dev. Er enthält die Verbindungsdaten (Netzwerkadressen und Gerätekennungen), die nach 60 Sekunden ablaufen, und nichts über deine Projekte.

Im selben WLAN funktioniert es einfach. Unterwegs bringst du beide Geräte ins selbe private Netz, zum Beispiel mit **Tailscale**: Installiere es auf dem Computer und dem Smartphone und melde dich mit demselben Konto an.

Ohne privates Netz kann das Smartphone [über die Cloud](../cloud/4-phone-and-notices.md) trotzdem deine Projekte lesen und deinen Computern Aufträge geben.

## Wenn etwas nicht klappt

- **Koppeln oder Wiederverbinden klappt nicht.** Prüfe, ob beide Geräte im selben WLAN oder im selben privaten Netz sind und ob das Netz die Geräte nicht voneinander abschottet. Stelle sicher, dass Desktop läuft und **Einstellungen ▸ Mobil** den Zugriff als eingeschaltet zeigt. Öffne dann den Kopplungsbildschirm erneut, um einen frischen QR-Code zu bekommen.
- **Die App zeigt Specrails Desktop aktualisieren.** Aktualisiere Desktop auf deinem Computer und prüfe es dann erneut.
- **Eine Aktion meldet, dass sie abgeschaltet ist.** Schalte sie in **Einstellungen ▸ MCP** in Desktop ein.
- **Ein Projekt fehlt.** Das Gerät ist vielleicht in **Einstellungen ▸ Mobil** in Desktop auf einige Projekte beschränkt.

## Gut zu wissen

- **Benachrichtigungen, solange die App offen ist.** Das Smartphone meldet in jedem Projekt, wenn ein Rail liefert, stoppt (mit der Regel, die es gestoppt hat) oder eine Änderung an einem Kriterium beantragt, und wenn dich etwas braucht. Ist die App geschlossen, bringt das Koppeln allein keine.
- **Benachrichtigungen bei geschlossener App** kommen [über die Cloud](../cloud/4-phone-and-notices.md#notices), wenn du dich auf dem Smartphone anmeldest und sie einschaltest.
- **Lass Desktop laufen.** Ein gekoppeltes Smartphone spricht mit einem laufenden Desktop. Schläft dein Computer oder wird Desktop beendet, pausieren die Live-Updates, bis er wieder da ist. [Computer wach halten](../insights/4-background-processes.md) verhindert das.
- **Auf dem Smartphone läuft nichts.** Repositorys, Anbieter-Sitzungen und die Arbeit der Agenten bleiben auf deinem Computer.
