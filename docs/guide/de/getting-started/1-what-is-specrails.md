# Was ist Specrails

Specrails macht aus dem, was du willst, eine Änderung, die du prüfen kannst. Du sprichst in einer **Mission** mit einem Agenten, bis klar ist, was du willst, speicherst es als **Spec**, und ein Agent baut sie in seiner eigenen Kopie deines Codes, bis sie als Pull Request geliefert ist.

## Der Weg einer Änderung

1. **Reden.** Öffne eine Mission und sag, was du willst. Der Agent liest dein Projekt und fragt, was er wissen muss. Siehe [deine erste Mission](../missions/1-first-mission.md).
2. **Festlegen.** Der Agent schreibt es als **Intent** auf: was stimmt, wenn es fertig ist, und wie jeder Punkt geprüft wird. Du beantwortest, was nur du entscheiden kannst, und sagst einmal Ja: Damit wird der Intent zu einer **Spec**. Siehe [vom Intent zur Spec](../missions/2-from-intent-to-spec.md).
3. **Bauen.** Ein Agent baut die Spec auf ihrem eigenen Branch, in ihrer eigenen Arbeitskopie: **live**, mit dir im Gespräch, oder **allein, auf einem Rail**, innerhalb der Regeln, die du festlegst. Siehe [live oder allein](../building/1-live-or-alone.md).
4. **Liefern.** Der Agent belegt jedes Kriterium, Specrails führt die Checks des Projekts aus, ein anderer Agent prüft die Änderung, und die Arbeit wird als Pull-Request-Entwurf geliefert. Siehe [Verifizierung, Review und Lieferung](../building/3-verification-review-and-delivery.md).
5. **Entscheiden.** Du mergst den Pull Request oder schließt oder verwirfst die Spec. Was auf dich wartet, steht in der [Liste „Offen“](7-the-inbox.md).

Der Agent arbeitet in seiner eigenen Arbeitskopie, nie in deinem Projektordner, und nichts erreicht deinen Hauptbranch, solange du es nicht mergst.

## Was wo läuft

Specrails ist eine einzige App. Sie arbeitet über eine Coding-CLI, die du installierst und bei der du dich anmeldest (Claude Code, Codex, Gemini oder Kimi), oder über eine lokale Engine, die du verbindest. Ihre Engine, **Specrails Core**, ist eingebaut: Du installierst sie nie und fügst sie nie zu deinen Repositorys hinzu. **Einstellungen ▸ Updates ▸ Specrails Core** zeigt die verwendete Version. Siehe [Updates](../settings/5-updates.md).

Deine Projekte, Missionen und Specs bleiben auf deinem Computer. Modellaufrufe gehen an den Anbieter, den du wählst, und können Geld kosten. Siehe [wo deine Daten liegen](../settings/4-where-your-data-lives.md).

Arbeitest du an mehr als einem Computer, hält ein [Cloud-Profil](../cloud/1-profiles.md) die Projekte, die du auswählst, auf allen auf demselben Stand, verschlüsselt, und zeigt sie dir auf dem Telefon.

Weiter mit der [Installation](2-installing-and-first-run.md).
