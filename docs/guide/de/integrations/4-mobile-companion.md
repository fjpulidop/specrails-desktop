# Der mobile Companion {#mobile-companion}

Specrails Companion ist die Smartphone- und Tablet-App zu deinem Specrails Desktop. Sie ist mehr als ein Fenster auf deine Rails: Du prüfst eine Lieferung und entscheidest sie, beantwortest, was auf dich wartet, verfolgst eine Mission, während der Agent schreibt, und startest die nächste Arbeit.

## Das Smartphone koppeln

Das Koppeln läuft über zwei QR-Codes, ganz ohne Tippen:

1. Öffne auf Desktop **Einstellungen ▸ Mobil**, schalte den Zugriff ein und wähle **Web-Companion koppeln**. Ein QR-Code erscheint.
2. Wähle in der Companion-App **Mit Desktop verbinden** und scanne ihn.
3. Das Smartphone zeigt einen zweiten QR-Code: Halte ihn vor die Kamera des Macs; Desktop bestätigt die Kopplung.

Du kannst dasselbe Smartphone mit mehreren Desktops koppeln (etwa dem Mac im Büro und dem zu Hause). In der App listet **Einstellungen ▸ Gekoppelte Desktops** sie auf, und der Titel auf der Startseite wechselt zwischen ihnen.

## Was du vom Smartphone aus tun kannst

- **Heute.** Oben auf der Startseite: was auf dich wartet, was läuft, was heute geliefert wurde und die heutigen Kosten. Öffne es für die Nutzungslimits jedes Anbieters und deine Budgetgrenzen, die du dort festlegen kannst.
- **Posteingang.** Beantworte die Frage eines Agenten, setze eine pausierte Ausführung fort (auch über ihr Kostenlimit hinaus), wiederhole eine fehlgeschlagene, erstelle einen Pull-Request-Entwurf, genehmige oder lehne ab. Zurückstellen oder als erledigt markieren: Desktop und das MCP sehen dasselbe. **Optionen ansehen** listet alles, was Desktop für eine Zeile anbietet und das Smartphone ausführen kann.
- **Lieferungen.** Lies die Prüfung einer Lieferung (was sich geändert hat, wie es geprüft wurde, worauf du achten solltest, Merge-Vorschau, CI und der Diff jeder Datei) und entscheide: Pull Request erstellen, mergen, Änderungen mit einer Notiz anfordern, CI reparieren oder verwerfen. Ein unumkehrbarer Schritt zeigt genau, was er tut, und wartet auf dein **Ja**.
- **Missionen.** Alle deine Missionen aus allen Projekten, mit Suche und Favoriten. Verfolge die Antwort, während der Agent schreibt, reihe eine Nachricht ein oder lenke die laufende Arbeit um, hänge ein Foto, einen Screenshot oder eine Datei an, entscheide die Karten der Mission (Spec erstellen, zuweisen, in Intent oder auf einem Rail bauen, die CI des PR reparieren), mach nach einem Nutzungslimit weiter und pausiere oder übergib ihren Intent. Umbenennen, archivieren, in den Papierkorb (mit Rückgängig) oder als Favorit markieren — dieselben Favoriten wie auf Desktop.
- **Board und Rails.** Erstelle Specs (schnell, explorativ oder geschrieben), bearbeite sie (Titel, Beschreibung, ein Foto) und verschiebe sie; starte Rails mit der Kostenprognose von Desktop und verfolge ihre Logs live. Eine fehlgeschlagene Ausführung erklärt, warum sie angehalten hat.
- **Tablets.** Auf einem breiten Bildschirm zeigen Missionen die Liste neben der Unterhaltung (und zwei Missionen nebeneinander), Lieferungen die Dateien neben dem geöffneten Diff, und das Board kann eine Spalte pro Status zeigen. Mit einer Tastatur sendet **⌘↵**, **Esc** geht zurück und **⌘1–3** wechselt den Bereich.

## Berechtigungen

Das Smartphone folgt denselben Schaltern wie das MCP: **Einstellungen ▸ MCP** legt fest, was es darf (schreiben, Geld ausgeben, unumkehrbare Schritte). In **Einstellungen ▸ Mobil** lässt sich jedes gekoppelte Gerät auf einige Projekte beschränken; Missionen und Entscheidungen brauchen alle Projekte.

## Unterwegs, außerhalb deines WLANs

Das Smartphone spricht direkt mit deinem Mac — nichts läuft über einen Cloud-Dienst. Im selben WLAN funktioniert es einfach. Unterwegs bringst du beide Geräte mit einem VPN wie **Tailscale** ins selbe private Netz: auf dem Mac und dem Smartphone installieren, mit demselben Konto anmelden, und der Companion erreicht deinen Mac wie zu Hause.

Wenn das Koppeln oder das Wiederverbinden nicht klappt:

- Prüfe, ob beide Geräte im selben WLAN (oder im selben Tailscale-Netz) sind und das Netz die Geräte nicht voneinander isoliert.
- Prüfe, ob Desktop läuft und **Einstellungen ▸ Mobil** den Zugriff als eingeschaltet zeigt.
- Öffne den Kopplungsbildschirm erneut, um einen neuen QR-Code zu bekommen.

## Gut zu wissen

- **Lokale Benachrichtigungen.** Solange die App offen ist, meldet das Smartphone, wenn ein Rail oder Loop fertig ist und wenn etwas auf dich wartet. Geschlossen empfängt es keine Push-Nachrichten: Nichts verlässt dein Netz.
- **Halte den Desktop wach.** Der Companion spricht mit einem laufenden Desktop; geht dein Mac in den Ruhezustand oder schließt die App, pausieren die Live-Updates, bis er zurück ist.
