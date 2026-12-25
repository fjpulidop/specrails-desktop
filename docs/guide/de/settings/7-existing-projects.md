# Die Prüfungen und Regeln deines Projekts {#existing-projects}

Ein bestehendes Projekt hat seine eigenen Tests, Builds und schriftlichen Regeln. Specrails nutzt sie, um jede Spec zu verifizieren, sodass die Arbeit des Agenten an denselben Maßstab gehalten wird wie deine.

## Verifikationsbefehle

**Projekteinstellungen ▸ Verifikationsbefehle** listet pro Repository die Prüfungen auf, die eine Spec verifizieren: Tests, Typprüfungen, ein Build. Jede [Verifizierung](../building/3-verification-review-and-delivery.md) führt sie in der Arbeitskopie der Spec aus, und ein Fehlschlag, den die Änderung verursacht hat, hält die Lieferung auf.

- **Projektprüfungen erkennen** füllt sie aus dem aus, was das Projekt schon festlegt.
- **Setup-Befehle** laufen vor jeder Verifizierung in der Arbeitskopie, zum Beispiel um einen Browser zu installieren, den die Tests brauchen. Sorge dafür, dass sie gefahrlos erneut laufen können.
- Ohne Befehle nutzt Specrails die Prüfungen, die es im Repository findet, und sonst die, die der Agent vorschlägt. Die Lieferung sagt das, damit du sie hier speichern kannst.
- Befehle, die auf [einem anderen deiner Computer](../cloud/2-several-computers.md) geschrieben wurden, laufen auf diesem erst, wenn du sie hier akzeptierst.

## Projektregeln {#project-rules}

**Projekteinstellungen ▸ Regeln ▸ Projektregeln** listet die Prüfungen auf, die dein Projekt schon ausführt (Lint, Typprüfungen, Tests, CI), und jede Regel, die in Dateien wie `CLAUDE.md` oder `AGENTS.md` steht, eingeteilt in:

- **Durchgesetzt**: Eine Prüfung garantiert sie schon.
- **Automatisierbar**: Eine Prüfung könnte es.
- **Nur manuell**: Jemand muss hinsehen.

Noch nicht eingestufte Regeln (zum Beispiel direkt nach dem Hinzufügen des Projekts, wenn die Inventur ohne Anbieter läuft) stehen unter **Nicht eingestuft**; **Inventur erneut ausführen** mit einem eingerichteten Anbieter stuft sie ein. Hat ein Projekt noch keine Verifikationsbefehle, bietet **Verifikationsbefehle** zuerst die hier gefundenen Prüfungen an.

Derselbe Abschnitt enthält **Regeln eines Rails**: das Limit und die anderen Regeln, mit denen jede neue Spec des Projekts beginnt. Siehe [Regeln und Limits](../building/2-rules-and-limits.md).
