# Mobile Apps testen

Mit dem Plugin Tapflow baut Specrails deine iOS- oder Android-App, öffnet sie in einem Fenster auf einem Simulator und lässt dich oder den Agenten sie ausprobieren. Nichts wird veröffentlicht oder zusammengeführt.

## Was du brauchst

**Einen Mac mit Apple Silicon.** Tapflow läuft weder unter Windows noch unter Linux noch auf Intel-Macs, weder für iOS noch für Android. Auf diesen Computern steht auf seiner Karte unter Plugins **nicht verfügbar**.

| Zum Testen auf | Du brauchst außerdem |
| --- | --- |
| **iOS Simulator** | Xcode 26 oder 27 |
| **Android-Emulator** | Das Android SDK; die Einrichtung kann es für dich installieren |

Es funktioniert mit nativen iOS- und Android-Apps, Flutter, React Native und Expo. Apps laufen auf Simulatoren und Emulatoren, nicht auf einem echten Smartphone.

## Einrichten

1. Öffne **Plugins** in der linken Seitenleiste und wähle auf der Karte **Tapflow** **Installieren**.
2. Drücke **Installieren**. Die Einrichtung läuft direkt dort in einem Terminal. Beantworte ihre Fragen: Sie fragt vielleicht nach deinem Mac-Passwort, installiert das Android SDK oder öffnet die Systemeinstellungen.
3. Wenn sie fertig ist, schalte Tapflow mit seinem Schalter ein.

Schalte es nur ein, solange du testest. **iOS und Android einrichten** führt die Einrichtung noch einmal aus.

## Deine App ausführen

Es gibt drei Wege:

- **Nach einer Lieferung.** Die Mission zeigt eine Karte **Auf Mobilgerät testen**. Drücke **Auf dem Gerät testen** oder wähle **iOS**, **Android** oder **Beide**. **Nicht jetzt** blendet sie aus.
- **Jederzeit.** Öffne **Loops**, suche **Auf Mobilgerät testen** und drücke **Auf einem Gerät ausführen…**. Wähle das Projekt, was getestet werden soll (**Aktueller Code**, **Eine Lieferung im Review** oder **Ein Branch**), die Plattform und, wenn du magst, das Gerät. Drücke **Auf Gerät ausführen**.
- **Den Agenten bitten.** Sag in einer Mission „starte die App auf dem iPhone“. Wenn du in einem [Intent](../missions/6-intent-mode.md) baust, führt er den Code dieses Intents aus.

Ist die App bereit, öffnet sich ihr Gerät in einem Fenster. Nutze die Maus als deinen Finger. **Öffnen** auf der Karte holt das Fenster zurück. Etwa eine Minute nachdem du es geschlossen hast, wird das Gerät heruntergefahren, um Speicher freizugeben.

## Deine Änderungen live sehen

Nachdem eine Mission die App gestartet hat, zeigt die Karte, wie deine Änderungen sie erreichen:

| Deine App | Was passiert |
| --- | --- |
| **React Native, Expo** | **Fast Refresh**: gespeicherte Dateien werden von selbst übernommen |
| **Flutter** | **Hot Reload**: gespeicherte Dateien werden von selbst übernommen. **Hot Restart** startet den Code der App neu |
| **Natives iOS oder Android** | Drücke **Neu bauen**, um sie auf demselben Gerät neu zu bauen und zu öffnen |

## In die App hineinsehen

Die Karte einer laufenden App hat außerdem:

- **App-Logs**: was die App beim Laufen schreibt, und ihre Abstürze.
- **Gerätesteuerung**: den Standort ändern, einen Link öffnen, einen Push senden, Berechtigungen setzen, zwischen hell und dunkel wechseln und mehr. Manche gelten nur für eine Plattform, und die App sagt es dir.
- **Debug**: CPU und Speicher der App. Unter iOS auch ihre Netzwerkanfragen.

## Die Tests ausführen

**Tests ausführen** auf der Karte führt die Tests aus, die dein Projekt schon hat, und seine Linter. Schlägt etwas fehl, siehst du, welcher Test und wo.

Der Agent kann auch **App-Flows** speichern: kurze Skripte, die durch die App tippen und das Ergebnis prüfen. Bitte ihn um einen, zum Beispiel „speichere einen Flow, der sich anmeldet und den Warenkorb öffnet“. Gibt es einen Flow, führt **Flows** neben dem Nachrichtenfeld einen aus oder **Alle ausführen**.

## Wenn etwas schiefgeht

- **Tapflow ist aus.** Schalte es unter **Plugins ▸ Tapflow** ein.
- **Die Android-Signierung ist auf diesem Mac nicht eingerichtet.** Der Build braucht eine Signaturdatei, die nicht auf deinem Mac liegt. Wähle **Signierung einrichten** oder **Mit temporärem Schlüssel signieren**, um die App trotzdem auszuprobieren.
- **Eine App auf dem Gerät verhindert die Installation.** Eine App mit anderer Signatur ist schon installiert. Drücke die Schaltfläche **Deinstallieren**; die Daten dieser App auf dem Emulator gehen verloren.
- **Das Gerät ist gesperrt.** Öffne es, gib seine PIN ein und drücke **Erneut ausführen**.
- **Der Build schlägt fehl.** **Log öffnen** zeigt jeden Schritt.
