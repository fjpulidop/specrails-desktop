# Rails & Jobs

Du hast Specs auf dem Board. Hier werden sie zu Code. Eine **Rail** ist die Spur, die eine Spec durch die komplette Pipeline schiebt — Architect → Developer → Reviewer → Ship — und dabei echte KI-Agents für dein Projekt laufen lässt. Diese Seite zeigt dir, wie du eine Rail startest, wie parallele Ausführung funktioniert und wie du der Arbeit live zusiehst.

## Was eine Rail ist

Stell dir deinen Bildschirm in zwei Hälften vor:

```
SpecsBoard (links)          Rails (rechts)
─────────────────            ─────────────────
#1 Login flow      ─┐
#2 Webhook retry    │  ziehen auf
#3 Cost limits      │ ────────────►   Rail 1   ▶ Play
#4 Audit log        │
                    └────────────►   Rail 2   ▶ Play
```

Eine Rail ist eine **Ausführungsspur**. Du ziehst eine Spec-Karte vom SpecsBoard auf eine Rail und drückst dann **▶ Play**. In Git-Repositories startet die Rail die Pipeline in einem isolierten Git-Worktree, damit die KI Dateien bearbeiten und Tests ausführen kann, ohne deinen aktiven Arbeitsbaum zu berühren. Ist das Projekt noch kein Git-Repo, degradiert Specrails klar sichtbar zur Ausführung im gemeinsamen Ordner und sagt dir, dass keine Branch- oder PR-Karte erscheinen wird.

Du kannst mehrere rails anlegen, um deine Arbeit in benannten Spuren zu organisieren (eine für das Feature, an dem du gerade dran bist, eine weitere, die dahinter wartet). Rails sind **dynamisch**: Der **+ Hinzufügen**-Button im Rails-Header erstellt eine neue Spur (bis zu 12 pro Projekt), und leere, inaktive Spuren lassen sich löschen. Jede rail ist server-gestützt — dein Spuren-Set übersteht Reloads und ist für den mobilen Companion und den eingebauten Agenten sichtbar; der Agent kann sogar selbst eine rail anlegen, wenn alle Spuren belegt sind.

## Eine Rail auf einer Spec starten

1. **Zieh eine Spec-Karte** vom SpecsBoard auf eine rail. Die ID der Spec taucht in der Spec-Liste der rail auf. (Du ziehst lieber nicht? Nutze das **Move to rail**-Popover auf der Spec-Karte — es zeigt pro rail einen Status-Punkt, damit du keine Arbeit auf eine belegte Spur ablegst.)
2. **Wähle einen Loop** im rail-Header. Eine rail führt einen **Loop** aus — das ist die Arbeit, die sie erledigt. Standard ist der eingebaute `Implement`-Loop; du kannst auch einen eigenen Loop wählen — einen selbst gebauten oder einen aus der Loop-Galerie (zum Beispiel `Freestyle` oder `SDD Quick (OpenSpec)`). Siehe [Der Loop Builder](the-loop-builder).
3. **Drück ▶ Play.**

Das war's. Die rail startet einen KI-CLI-Prozess im richtigen Ausführungskontext und legt mit der Pipeline los.

### Was im rail-Header steckt

| Element | Was es macht |
|---------|--------------|
| **Status-Pill** | `idle`, `running` oder `failed`. Es gibt kein eigenes „completed“ — eine rail kehrt auf `idle` zurück, wenn ihr Job sauber durchläuft. |
| **Spec-Liste** | Die IDs, die dieser rail zugewiesen sind. Zieh weitere hinein oder heraus, um sie wieder zu lösen. |
| **Loop-Auswahl** | Der Loop, den diese rail ausführt — der eingebaute `Implement` oder ein eigener Loop. Siehe Tabelle unten. Pro rail gespeichert. |
| **▶ Play / ■ Stop** | Starten oder abbrechen. |

### Was eine rail ausführt: Loops {#rail-loops}

Eine rail führt einen **Loop** aus — das Rezept für die Arbeit. Ein Loop ist **eingebaut** und deckt den gängigen Fall ab; jeder andere Loop ist ein eigener Loop, den du aus der Galerie hinzufügst oder selbst baust:

| Eingebauter Loop | Befehl | Was er macht |
|------|---------|--------------|
| **Implement** | `/specrails:implement` | Ein Job für alle Specs auf der rail. Durchläuft die komplette Pipeline Architect → Developer → Reviewer → Ship. Der Alltagsstandard. |

**Freestyle** und **SDD Quick (OpenSpec)** sind nicht mehr eingebaut. Sie sind gewöhnliche Vorlagen in der Loop-Galerie: Füge eine unter **Loops → Vorlagen** hinzu, veröffentliche deine Kopie und wähle sie auf einer rail wie jeden eigenen Loop. Die App bietet sie nie von selbst an, und eine rail, die auf eine von beiden gesetzt war, wechselt zurück auf `Implement`. Freestyle braucht einen Provider mit Freestyle-Unterstützung (Claude, Codex, Gemini, Kimi oder eine lokale Engine).

Für mehrere Specs legst du zusammengehörige (bis zu 3) auf eine rail — `Implement` führt sie als einen gemeinsamen Job aus — oder verteilst unabhängige Specs auf mehrere rails: Jede git-gestützte rail läuft parallel in ihrem eigenen isolierten Worktree.

Auch die eingebauten Loops sind bearbeitbar: Bearbeite einen im Loop Builder und veröffentliche ihn, dann führt jede rail, die ihn wählt, deine Version aus (mit **Original wiederherstellen** gehst du zurück).

Über die eingebauten Loops hinaus kannst du **deine eigenen Loops bauen** — einen verify → fix → verify-Zyklus wiederholen, bis ein Ziel erreicht ist, Shell-Befehle zwischen KI-Schritten verketten und mehr. Diese eigenen Loops erscheinen in derselben Loop-Auswahl. Das ist die nächste große Idee: [Der Loop Builder](the-loop-builder).

## Die Job-Queue

Jedes Mal, wenn du Play drückst, wird der rail-Lauf zu einem **Job**. Die wichtigste Regel, die du verinnerlichen solltest:

> **Rails laufen parallel.** Jeder Git-gestützte Start isoliert seine Arbeit in einem Git-Worktree pro Spec — mehrere rails können also gleichzeitig im selben Projekt laufen, ohne sich in die Quere zu kommen. Neue Arbeit endet in einer **In Prüfung**-Entscheidungskarte, über die du eine Draft-PR erstellen oder verwerfen kannst; Follow-up-Arbeit für eine Spec mit bereits offener PR setzt diese PR-Branch fort, statt erneut vom Integrations-Branch zu starten.

Du willst alles auf einmal starten? Der Button **Alle starten** im Rails-Header startet jede startbereite Spur in einem Rutsch — nach einer einzigen Bestätigung, die die Gesamtkosten einordnet (N rails × KI-Ausgaben). Leere, bereits laufende oder auf eine PR-Entscheidung wartende rails werden übersprungen und in einem kompakten Zusammenfassungs-Toast gemeldet. Der eingebaute Agent hat dieselbe Fähigkeit über `specrails_rails(launch_all)` — und legt eine frische rail an, wenn keine freie Spur existiert.

Solange der Dialog **Launch all** offen ist, bereitet Specrails im Hintergrund bereits bis zu drei Worktrees vor, sodass die Rails nach deiner Bestätigung schneller starten; ein Start ohne vorbereiteten Worktree befüllt ihn, während er fetcht. Dein Git-Hook `post-checkout` läuft weiterhin genau einmal pro neuem Worktree. Schließt du den Dialog ohne Start, wird das Vorbereitete verworfen.

Projekte ohne Git haben keine Worktree-Isolation und keine PR-Fortsetzung. Sie können trotzdem laufen, aber die Rail schreibt direkt in den gemeinsamen Projektordner und das Ergebnis wird manuell über das Spec-Board akzeptiert oder zurückgenommen.

Es gibt keinen globalen Regler für die Parallelität. Die einzige automatische Bremse ist budgetbasiert: Wenn du ein Tagesbudget gesetzt hast (pro Projekt oder app-weit), pausiert die Queue von selbst, sobald die Ausgaben des Tages das Limit erreichen.

## Beim Laufen zusehen

Jeden Job findest du unter **Jobs** in der rechten Seitenleiste des Projekts — eine Kartenliste, die neuesten zuerst. Jede Karte zeigt ein Status-Badge, das Profil-Badge, ein Prioritäts-Badge, die Dauer, die Kosten und den gestarteten Befehl. Über der Liste:

- **Status-Filter-Chips** — zeigen nur Jobs in einem bestimmten Status.
- **Datumsbereich-Filter** — engt auf ein Zeitfenster ein.
- **Compare** — wähle zwei Jobs und betrachte sie nebeneinander.

Klick auf eine beliebige Karte, um die **Job-Detail-Ansicht** zu öffnen, in der das Live-Streaming-Log und die Live-Metriken stecken — und in der dir bei Claude-Jobs ein Chat-Composer erlaubt, **dem laufenden Agenten Fragen zu stellen oder ihn mitten im Lauf zu lenken**, ohne irgendetwas anzuhalten. Das ist die nächste Seite: [Die Job-Detail-Ansicht](the-job-detail-view).

## Einen Job abbrechen

Klick im rail-Header auf **■ Stop**. Die App sendet `SIGTERM` an den Subprozess, wartet **5 Sekunden** auf einen sauberen Ausstieg und schickt dann `SIGKILL`. Es bleibt nichts halb gestartet zurück.

## Alles stoppen

Wenn etwas nicht stimmt:

- **Eine einzelne rail** — klick in ihrem Header auf **■ Stop**.
- **Auto-Pause beim Budget** — setze ein Tagesbudget, und die Queue pausiert sich selbst, sobald die Ausgaben des Tages das Limit erreichen.
- **Alles** — beende die Desktop-App oder führe `specrails-desktop stop` aus.

## Lokal integrieren mit nicht committeten Änderungen

**Lokal integrieren** führt eine freigegebene Lieferung auf diesem Rechner ohne PR in deinen Integrationsbranch (zum Beispiel `main`) zusammen. Ein sauberer Checkout ist nicht nötig:

- Nicht committete Änderungen, die die gelieferten Dateien nicht berühren, bleiben einfach, wo sie sind.
- Berühren deine Änderungen dieselben Dateien, sichert Specrails sie als git stash namens `specrails: before integrating #N (…)`, integriert und spielt sie zurück. Die Meldung lautet sinngemäß: Änderungen gesichert, #N integriert, wiederhergestellt.
- Führt das Zurückspielen zu Konflikten mit dem integrierten Code, lässt Specrails den Branch genau wie integriert und **behält den Stash** — nichts geht verloren. Die Karte zeigt *Deine lokalen Änderungen sind als Stash gesichert* mit den Konfliktdateien, **Meine Änderungen wiederherstellen** (erneuter Versuch, etwa nachdem du den Code geändert hast) und den Stash-Namen zum Kopieren. Anschließend stellt Specrails sie selbst auf einem neuen Branch `specrails/restore-local-<id>` in einem separaten Worktree wieder her: Lassen sie sich dort konfliktfrei anwenden, committet es sie; andernfalls arbeitet ein KI-Konfliktlöser nur in diesem Worktree, bewahrt deine Absicht und den integrierten Code, und Specrails committet das Ergebnis. Die Karte listet die wiederhergestellten Dateien; **Nach <Branch> zurückholen** bringt sie auf deinen Branch (erst dann wird der Stash verworfen) und **Wiederhergestellten Branch verwerfen** entfernt den Branch und behält den Stash. Eine Mission wird nur informiert; sie muss nie etwas ausführen. Von Specrails generierte OpenSpec-Skills und -Befehle (etwa `.claude/skills/openspec-*/SKILL.md`) gelten nicht als deine Änderungen: Bei einem Konflikt behalten sie die integrierte Version.
- Ignorierte Dateien werden nie gestasht: kollidiert eine davon mit der Lieferung, bittet Specrails dich, sie vorher zu verschieben.
- Stoppt die App zwischen Sichern und Wiederherstellen, stellt sie deine Änderungen beim nächsten Öffnen des Projekts wieder her (nur wenn derselbe Branch ausgecheckt ist).

## Mit einem Integrationsbranch arbeiten {#integration-branch}

Jedes Repository kann einen Integrationsbranch haben, zum Beispiel `staging` (**Projekteinstellungen → Allgemein → Repositories und Ordner**). Neue Rails und Missionen zweigen davon ab, und **Lokal integrieren** führt dort zusammen.

- **Neue Arbeit startet von der neuesten Version.** Specrails holt zuerst `origin` (`fetch`). Hat Ihr lokaler Branch integrierte Commits, die `origin` noch nicht hat, startet neue Arbeit vom lokalen Branch und enthält so, was Sie integriert, aber noch nicht gepusht haben. Hat jede Seite Commits, die der anderen fehlen, startet sie vom lokalen Branch und protokolliert eine Warnung: Führen Sie `pull` aus, um die anderen einzubeziehen.
- **Nach lokaler Integration pushen** (in den Einstellungen des Repositorys) lässt **Lokal integrieren** den Integrationsbranch auch nach `origin` pushen, damit andere Personen und andere Computer ebenfalls davon ausgehen. Der Push wird nie erzwungen: Ist `origin` weitergezogen, bleibt die Integration auf diesem Computer, und Hinweis und Karte melden den fehlgeschlagenen Push mit dem Befehl, um ihn abzuschließen. Standardmäßig aus. Von einem Agenten: `specrails_projects` `repository_update` mit `options.pushAfterLocalMerge`.
- **Nach einem Release aufholen.** Mit dieser Option spult **Lokal integrieren** Ihren lokalen Integrationsbranch zuerst vor, wenn `origin` weitergezogen ist und Ihr Branch nur zurückliegt (zum Beispiel nachdem ein Release `main` zurück in `staging` gebracht hat), damit die Integration darauf aufbaut und der Push durchgeht. Es wird nie gemergt oder erzwungen: Ein Branch mit eigenen, nicht gepushten Commits oder nicht committete Änderungen, die das Vorspulen überschreiben würde, bleiben unverändert, und der Push meldet es.

## Zeit- und Kostenprognose {#launch-forecast}

Bevor du auf Starten drückst, kann ein Rail zeigen, wie lange vergleichbare Läufe üblicherweise dauern und, wo es sinnvoll ist, was sie üblicherweise kosten, zum Beispiel *Üblicherweise 6–9 Min. · 2–4 $ für solche Läufe*.

Die Spanne ist die mittlere Hälfte deines eigenen Verlaufs: das 25. bis 75. Perzentil abgeschlossener Läufe in diesem Projekt mit demselben Loop oder Befehl und derselben Engine. Es braucht mindestens 5 vergleichbare Läufe. Bis dahin steht in der Zeile *Noch nicht genug Verlauf* statt einer Vermutung. Es zählen nur vom Anbieter gemeldete Kosten; geschätzte Kosten bleiben außen vor. Es ist eine Schätzung, nie eine Rechnung.

Der Dollarbetrag erscheint nur, wenn bekannt ist, dass die Engine nach Verbrauch abrechnet (zum Beispiel mit einem API-Schlüssel). Bei einem Abo-Tarif oder solange die Abrechnungsart noch nicht bekannt ist, wird nur die Zeit angezeigt. Enthält die Rail mehrere Specs, gilt die Spanne für eine Spec und sagt das mit *(pro Spec)*. Könnten die heutigen Ausgaben plus das obere Ende der Spanne dein Tagesbudget erreichen, ergänzt die Zeile *Könnte am Budget pausieren* mit einem Link zu den Budgeteinstellungen. Ist das heutige Budget bereits aufgebraucht, bittet Starten zuerst um Bestätigung, weil der Lauf bis zum Zurücksetzen pausieren würde.


## Nutzungslimits {#usage-limits}

Abonnements begrenzen, wie viel du in einem 5-Stunden- und einem Wochenfenster nutzen kannst. Die App liest dieses Limit beim Anbieter mit, während deine Läufe arbeiten, und kennt so den genauen Reset-Zeitpunkt eines Fensters, statt ihn aus dem Text des Anbieters zu raten.

- **Statusleiste.** Die Nutzungsanzeige zeigt den Anbieter, der seinem Limit am nächsten ist; sie wird bei 80 % eines Fensters gelb und bei 90 % rot und nennt dabei den Anbieter. Einstellungen ▸ Abonnementnutzung zeigt dieselben Zahlen. Lehnt der Anbieter Anfragen ab, steht dort *Limit · Reset 15:00*, und eine Benachrichtigung sagt es einmal (Kategorie **Ausgabenlimits** unter Einstellungen ▸ Benachrichtigungen).
- **Prüfungen vor dem Start.** **Alle starten** prüft in ein, zwei Sekunden: freien Speicher dort, wo die Worktrees liegen (unter 1 GB wird nicht gestartet, unter 5 GB gewarnt), ob jede Engine und GitHub angemeldet sind und wie viel Kontingent übrig ist. N Rails in ein Fenster ab 80 % oder in ein abgelehntes zu starten zeigt eine Warnung mit der Reset-Zeit. Eine fehlgeschlagene Prüfung blockiert den Start, bis du sie behebst.
- **Am Limit pausiert.** Erreicht ein Lauf das Limit, pausiert er statt fehlzuschlagen. Er setzt beim Reset von selbst fort und wiederholt den abgelehnten Schritt. Schalte das für einen Lauf mit **Nicht von selbst fortsetzen** ab, setze ihn sofort mit **Jetzt fortsetzen** fort oder, bei einem Loop, dessen Schritte die App ausführt, **Jetzt mit** einem anderen Anbieter **fortsetzen**; der neue Anbieter erhält das bisher Erledigte als Kontext, nie als Anweisungen. Die Pause übersteht einen Neustart. Ein Lauf startet nie, während der Computer schläft: Er wartet, bis dieser zwei Minuten wach ist.
- **Missionen.** Ein Missionszug, der das Limit erreicht, hinterlässt eine Karte mit der Reset-Zeit. Er setzt nie von selbst fort: Wähle **Um 15:00 fortsetzen** oder **Jetzt mit** einem anderen Anbieter **fortsetzen**.

Nach drei Ablehnungen in Folge stoppt der Lauf mit der Meldung des Anbieters, wie bisher.

## Wie es weitergeht

- [Der Loop Builder](the-loop-builder) — was eine rail ausführt und wie du deine eigenen Loops baust.
- [Die Job-Detail-Ansicht](the-job-detail-view) — Phasen, Live-Metriken, Ticket-Karten.
