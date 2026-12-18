# Installieren und deinen Anbieter verbinden

Installiere Specrails, prüfe die Voraussetzungen und melde dich bei dem Anbieter an, den du nutzen willst, bevor du einen Agenten arbeiten lässt.

## Die Anwendung wählen

Lade auf der [Download-Seite](https://specrails.dev/download) ein Installationsprogramm für deinen Rechner herunter. Sie listet die Installer auf, die auf [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest) veröffentlicht sind. Die nativen Builds gibt es für macOS auf Apple Silicon (`.dmg`) und für Windows auf x64 oder ARM64 (`.exe`). Die native App bringt das Node.js, npm und Git mit, das sie braucht. Auf einem frischen Rechner brauchst du für Specrails meist nichts weiter.

Die npm-Distribution stellt Specrails im Browser bereit und braucht Node.js 20.19+, Git und eine angemeldete Anbieter-CLI:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Öffne `http://127.0.0.1:4200`. Das installiert nicht die native App und aktiviert keine eigenen nativen Missionsfenster. Vermeide es, beide Distributionen auf demselben Port zu betreiben.

In beiden Fällen ist Desktop die einzige Specrails-Software, die du installierst. Die native App enthält Specrails Core, ihre Engine; die npm-Distribution lädt die passende Core-Version selbst herunter, wenn sie ein Projekt vorbereitet.

## Die Einrichtung abschließen

Installiere mindestens einen unterstützten Anbieter und melde dich mit seiner eigenen CLI an, zum Beispiel Claude Code oder Codex CLI. Du kannst stattdessen auch eine [lokale Engine](../integrations/1-ai-providers.md) verbinden. Specrails erkennt die installierten CLIs. Fehlt ein nötiges Tool, zeigt **Mehr Infos** die Installationsbefehle für dein Betriebssystem, und du kannst ohne Neustart erneut prüfen.

Ein Konto musst du nicht anlegen. Specrails öffnet sich in Mission, und eine kurze geführte Tour zeigt dir mit kleinen Karten die Umgebung. Auf der ersten Karte wählst du die Sprache und ein helles oder dunkles Erscheinungsbild; mit **Tour überspringen** beendest du sie jederzeit. Wenn du ein Projekt hinzufügst, bereitet Desktop mit Core die Workflow-Dateien für dein Projekt vor: Es gibt kein separates Core-Paket zu installieren und keinen Befehl auszuführen, und Core enthält kein Modell-Abo.

Wenn du von Claude Code oder Codex kommst, beginnt es genauso: ein Chat mit deinem Repository. Die zweite Karte zeigt, was Specrails drumherum ergänzt (isolierte, parallele Arbeit, Arbeit über Nacht, dein Handy, Lieferung als Pull Request); **Weiter** geht weiter. Board, Specs, Rails, Intent und Loops erscheinen, sobald sie nützlich werden, jeweils mit einem einzeiligen Hinweis beim ersten Mal. Siehe das [Glossar](9-glossary.md), oder wähle **Alles anzeigen** unten in der Seitenleiste, um sofort alles zu sehen.

Meldet die Einrichtung eine fehlende Laufzeit oder ein ausstehendes Update, behebe das in Desktop, bevor du Umsetzungen startest. **Einstellungen ▸ Updates ▸ Specrails Core** zeigt die verwendete Core-Version und bietet nach einem unterbrochenen Update **Update abschließen** an. Versuche nicht, Core von Hand zu installieren. Behalte die gemeldete Fehlermeldung: Eine leere Ansicht beweist nicht, dass deine Projekte gelöscht wurden.

Weiter: [das Beispielprojekt ausprobieren](3-try-the-sample-project.md) oder [dein Projekt hinzufügen](4-adding-your-first-project.md).
