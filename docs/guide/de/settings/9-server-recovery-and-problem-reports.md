# Wenn der lokale Server stoppt {#server-recovery}

Specrails betreibt auf deinem Computer einen kleinen Server, der deine Projekte, Rails, Missionen und Terminals am Laufen hält. Die Desktop-App überwacht ihn und startet ihn neu, wenn er stoppt.

## Was passiert, wenn der Server stoppt

- **Specrails startet ihn für dich neu.** Der Server kommt unter derselben Adresse zurück und offene Fenster verbinden sich von selbst neu; die Statusleiste zeigt einige Sekunden lang **Verbinde neu…**.
- **Ein Banner erklärt, was passiert ist**: wann der Server gestoppt hat und warum (ein Exit-Code oder ein Signal). Arbeit, die in diesem Moment lief, wurde möglicherweise unterbrochen: Prüfe ihren Status und starte sie bei Bedarf erneut.
- **Höchstens drei Neustarts pro Minute.** Stoppt der Server immer wieder, hört Specrails mit den Neustarts auf, um kein Problem zu verdecken, und zeigt einen Dialog. Wähle **Try again**, um ihn jetzt zu starten, oder beende Specrails und öffne es erneut. Deine gespeicherten Projekte bleiben auf der Festplatte.
- **Auch der nächste Start erklärt es.** Wurde Specrails geschlossen, während der Server gestoppt war, erscheint das Banner beim nächsten Öffnen.

Wähle **Schließen** im Banner, wenn du es gelesen hast; für diese Stopps erscheint es nicht mehr.

## Problem melden {#report-a-problem}

**Problem melden** speichert auf deinem Computer ein ZIP, das hilft zu verstehen, was schiefgelaufen ist. Es wird nichts hochgeladen: du entscheidest, ob und mit wem du es teilst.

Du öffnest es über:

- **Problem melden** im Banner,
- **Einstellungen ▸ Info ▸ Problem melden**,
- die Befehlspalette (**⌘K**), indem du *Problem melden* eingibst.

Vor dem Speichern listet das Fenster jede Datei des Berichts auf und zeigt ihren Inhalt. Das ZIP enthält genau das, was du siehst:

| Datei | Inhalt |
| --- | --- |
| `README.txt` | Was der Bericht ist und was jede Datei enthält |
| `system.json` | App- und Core-Version, Betriebssystem, Speicher |
| `settings.json` | App-Einstellungen ohne Tokens, Schlüssel, Passwörter, Umgebungswerte und Header |
| `server.log` | Ausgabe des laufenden Servers seit seinem Start |
| `sidecar-stderr.log` | Aktuelle Fehlerausgabe des Servers, auch früherer, gestoppter Läufe (Desktop-App) |
| `desktop.log` | Wann der Server gestartet, gestoppt und neu gestartet wurde (Desktop-App) |
| `crashes.json` | Jeder unerwartete Stopp mit seinen letzten Fehlerzeilen |
| `stalls.json` | Momente, in denen der Server nicht reagierte |

Tokens, API-Schlüssel, Passwörter, private Schlüssel und Zugangsdaten in URLs werden durch `***` oder `[REDACTED]` ersetzt, dein Benutzerordner erscheint als `~`. Lies die Dateien trotzdem, bevor du sie teilst: Ein Projekt- oder Dateiname, den du als privat ansiehst, kann vorkommen.

## Reaktionsfähigkeit {#responsiveness}

Das Popover **App-Ressourcen** in der Statusleiste zeigt auch die **Reaktionsfähigkeit**: wie viele Verzögerungen es gab (Momente von 200 ms oder mehr, in denen die App nicht reagieren konnte), die längste davon und wann die letzte auftrat. Häufige lange Verzögerungen sind einen Problembericht wert; er enthält die technischen Details.
