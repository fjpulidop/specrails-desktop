# Wenn der lokale Server stoppt {#server-recovery}

Specrails betreibt einen kleinen Server auf deinem Computer, der deine Projekte, Missionen, Specs und Terminals am Laufen hält. Die Desktop-App überwacht ihn und startet ihn wieder, wenn er stoppt.

## Was passiert, wenn der Server stoppt

- **Specrails startet ihn für dich neu.** Der Server kommt unter derselben Adresse zurück, und die offenen Fenster verbinden sich von selbst wieder; die Statusleiste zeigt ein paar Sekunden lang **Verbinde neu…**.
- **Ein Banner erklärt, was passiert ist**: wann der Server stoppte und warum (ein Exit-Code oder ein Signal). Ein Zug einer Mission, der in diesem Moment lief, wurde vielleicht unterbrochen: Prüfe ihn und sende bei Bedarf erneut. Specs, die allein gebaut werden, machen von selbst weiter.
- **Höchstens drei Neustarts pro Minute.** Stoppt der Server immer wieder, hört Specrails auf, ihn neu zu starten, um kein Problem zu verdecken, und zeigt einen Dialog auf Englisch. Wähle **Try again**, um ihn jetzt zu starten, oder beende Specrails und öffne es erneut. Deine gespeicherten Projekte bleiben auf der Festplatte.
- **Auch der nächste Start erklärt es.** Wurde Specrails geschlossen, während der Server gestoppt war, erscheint das Banner beim nächsten Öffnen.

Wähle **Schließen** auf dem Banner, sobald du es gelesen hast; für diese Stopps erscheint es nicht wieder.

## Ein Problem melden {#report-a-problem}

**Problem melden** speichert ein ZIP auf deinem Computer, das jemandem hilft zu verstehen, was schiefgelaufen ist. Nichts wird hochgeladen: Du entscheidest, ob und mit wem du es teilst.

Öffne es über:

- **Problem melden** auf dem Banner,
- **Einstellungen ▸ Info ▸ Problem melden**,
- die Befehlspalette (**⌘K**), indem du *Problem melden* tippst.

Vor dem Speichern listet das Fenster jede Datei des Berichts auf und zeigt ihren Inhalt. Das ZIP enthält genau das, was du siehst:

| Datei | Inhalt |
| --- | --- |
| `README.txt` | Was der Bericht ist und was jede Datei enthält |
| `system.json` | Versionen von App und Core, Betriebssystem, Arbeitsspeicher |
| `settings.json` | App-Einstellungen, ohne Tokens, Schlüssel, Passwörter, Umgebungswerte oder Header |
| `server.log` | Ausgabe des laufenden Servers seit seinem Start |
| `sidecar-stderr.log` | Neuere Fehlerausgabe des Servers, auch von früheren Läufen, die stoppten (Desktop-App) |
| `desktop.log` | Wann der Server startete, stoppte und neu gestartet wurde (Desktop-App) |
| `crashes.json` | Jeder unerwartete Stopp, mit seinen letzten Fehlerzeilen |
| `stalls.json` | Momente, in denen der Server nicht reagierte |

Tokens, API-Schlüssel, Passwörter, private Schlüssel und Zugangsdaten in URLs werden durch `***` oder `[REDACTED]` ersetzt, und dein Home-Ordner wird als `~` angezeigt. Lies die Dateien trotzdem, bevor du sie teilst: Ein Projekt- oder Dateiname, den du für privat hältst, kann noch auftauchen.

## Reaktionsfähigkeit {#responsiveness}

Das Popover **App-Ressourcen** in der Statusleiste zeigt auch die **Reaktionsfähigkeit**: wie viele Verlangsamungen es gab (Momente von 200 ms oder mehr, in denen die App nicht reagieren konnte), die längste und wann die letzte war. Häufige lange Verlangsamungen sind einen Problembericht wert, der die technischen Details enthält.
