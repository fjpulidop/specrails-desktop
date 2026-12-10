# In einem bestehenden Projekt arbeiten {#existing-projects}

Diese Funktionen helfen Läufen, ein bereits bestehendes Projekt zu respektieren: was eine Spec ausklammert, die Fragen, die der Architekt vor der Planung hat, welche Anforderungen ein Test wirklich belegt, wie du alten Code beschreibst, bevor du ihn änderst, und die Regeln, die dein Team schon aufschreibt. Unterstützt dein Specrails Core eine davon noch nicht, ist ihr Schalter aus und bittet dich, [Core zu aktualisieren](5-updates.md).

## Nicht im Umfang

Jede Spec kann auflisten, was sie bewusst **nicht** ändert. Quick und Explore füllen es für dich aus; im Spec-Fenster erscheint es als **Nicht im Umfang** unter der Beschreibung, ein Eintrag pro Zeile, und du kannst es wie jedes andere Feld bearbeiten. Die Agenten sehen es bei jedem Start zusammen mit der Spec.

## Fragen des Architekten in Jira

Schalte unter **Projekteinstellungen ▸ Regeln ▸ Verankerung in bestehenden Projekten** **Klärungsfragen des Architekten in Jira posten** ein. Hält ein Lauf an, weil der Architekt eine Antwort braucht, oder macht er auf Annahmen hin weiter, postet Specrails sie als einen Kommentar am verknüpften Jira-Vorgang. Antworte in Jira auf diesen Kommentar: Die Antwort wird der Spec als Klärung hinzugefügt, und der nächste Lauf der Spec liest sie. Einen pausierten Lauf kannst du weiterhin in der App beantworten.

## Nachgewiesene Anforderungen

Nennt ein Test die Anforderung, die er belegt (`[spec:<capability>/<requirement>]` in seinem Titel), zeigt die Review-Seite **Nachgewiesene Anforderungen X/Y**: welche Anforderungen ein bestandener Test belegt, für welche es noch keinen gibt und welche die Änderung selbst berührt hat. Analytics zeigt dasselbe pro Loop. Damit die CI fehlschlägt, wenn eine geänderte Anforderung keinen Test hat, füge nach deinen Tests `specrails-core pipeline trace --check --tests-passed` hinzu.

Die Loop-Bibliothek bietet auch die **Drift-Prüfung**, einen schreibgeschützten Loop, der vergleicht, was jede Spec sagt, mit dem, was der Code tut, und jeden Widerspruch auflistet. Er ändert nichts.

## Baseline bei Berührung

Schalte am selben Ort **Baseline bei Berührung** ein, damit eine Änderung, die Code erreicht, den keine Spec beschreibt, damit beginnt, ihn zu beschreiben: Tests, wie sich der Code heute verhält, am unveränderten Code bewiesen, und eine kurze Spec dessen, was existiert. Die Review-Seite zeigt **Spec für den Code erstellt, den die Arbeit berührt hat** mit dem Modul, den Anforderungen und den Tests, und ihre Kosten werden getrennt von der Änderung gezeigt. Schlagen diese Tests am unveränderten Code fehl, hält der Lauf an, bevor er das Modul bearbeitet, und sagt es.

## Projektregeln {#project-rules}

**Projekteinstellungen ▸ Regeln ▸ Projektregeln** listet die Prüfungen, die dein Projekt schon ausführt (Lint, Typprüfungen, Tests, CI), und jede Regel, die in Dateien wie `CLAUDE.md` oder `AGENTS.md` steht, sortiert in:

- **Durchgesetzt**: Eine Prüfung garantiert es schon.
- **Automatisierbar**: Eine Prüfung könnte es. **Spec erstellen** macht daraus mit einem Klick eine Spec.
- **Nur manuell**: Jemand muss hinsehen. Diese erscheinen auf jeder Review-Seite unter **Menschliche Prüfung nötig**.

Regeln, die Core noch nicht einstufen konnte (zum Beispiel direkt nach dem Hinzufügen des Projekts, wenn die Inventur offline läuft), stehen unter **Nicht eingestuft**; **Inventur erneut ausführen** mit einem eingerichteten Anbieter stuft sie ein.

**Inventur erneut ausführen** aktualisiert die Liste. Hat ein Projekt noch keine Verifikationsbefehle, bietet **Projekteinstellungen ▸ Verifikationsbefehle** zuerst diese Prüfungen an.
