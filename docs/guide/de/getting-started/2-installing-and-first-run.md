# Installieren und deinen Anbieter verbinden

Installiere Specrails, prüfe die Voraussetzungen und melde dich bei dem Anbieter an, den du nutzen willst, bevor du einen Agenten arbeiten lässt.

## Die Anwendung wählen

Lade einen Installer für deinen Rechner von der [Download-Seite](https://specrails.dev/download) herunter. Sie listet die Installer, die auf [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest) veröffentlicht sind. Native Builds gibt es für macOS auf Apple Silicon (`.dmg`) und Windows auf x64 oder ARM64 (`.exe`). Die native App bringt Node.js, npm und Git mit, die sie braucht, sodass ein frischer Rechner von Specrails meist nichts weiter benötigt.

Die npm-Distribution stellt Specrails in einem Browser bereit und braucht Node.js 20.19+, Git und eine angemeldete Anbieter-CLI:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Öffne `http://127.0.0.1:4200`. Damit wird weder die native App installiert noch werden eigene Missionsfenster möglich. Betreibe nicht beide Distributionen auf demselben Port.

So oder so ist Desktop die einzige Specrails-Software, die du installierst. Specrails Core, ihre Engine, ist dabei.

## Die Einrichtung abschließen

Installiere mindestens einen unterstützten Anbieter mit seiner eigenen CLI und melde dich dort an: Claude Code, Codex, Gemini oder Kimi. Du kannst stattdessen auch eine [lokale Engine](../integrations/1-ai-providers.md) verbinden. Specrails erkennt die installierten CLIs; fehlt ein nötiges Werkzeug, zeigt **Mehr Infos** die Installationsbefehle für dein Betriebssystem, und du kannst ohne Neustart erneut prüfen.

Es gibt kein Konto anzulegen. Specrails öffnet sich in Mission, und eine kurze Tour zeigt dir mit kleinen Karten alles. Auf der ersten Karte wählst du die Sprache und ein helles oder dunkles Aussehen; **Tour überspringen** beendet sie jederzeit.

Sind deine Projekte auf einem anderen Computer schon in einem Cloud-Profil, [füge diesen hinzu](../cloud/1-profiles.md#second-computer).

Wenn du von Claude Code oder Codex kommst, fängt es genauso an: ein Chat mit deinem Repository. Board, Specs und Rails erscheinen, sobald sie nützlich werden, jeweils mit einem einzeiligen Hinweis, wenn du ihnen zum ersten Mal begegnest. Siehe das [Glossar](8-glossary.md), oder wähle **Alles anzeigen** unten in der Seitenleiste, um sie alle sofort zu sehen.

Meldet die Einrichtung eine fehlende Laufzeitumgebung oder ein ausstehendes Update, behebe das in Desktop, bevor du etwas baust. **Einstellungen ▸ Updates ▸ Specrails Core** zeigt die verwendete Core-Version und bietet nach einem unterbrochenen Update **Update abschließen** an; versuche nicht, Core von Hand zu installieren. Bewahre die gemeldete Fehlermeldung auf: Eine leere Ansicht beweist nicht, dass deine Projekte gelöscht wurden.

Weiter: [das Beispielprojekt ausprobieren](3-try-the-sample-project.md) oder [dein Projekt hinzufügen](4-adding-your-first-project.md).
