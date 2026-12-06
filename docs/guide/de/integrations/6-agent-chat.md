# Specrails per Chat steuern (Agent Chat)

Der **Agent Chat** ist ein Copilot, der *innerhalb* von Specrails lebt und die gesamte App für dich steuern kann. Statt dich durch Projekte, Specs, Rails und Analytics zu klicken, fragst du einfach: *„Wie viele Jobs waren diese Woche erfolgreich?“*, *„Erstelle eine Spec für Social Login im API-Projekt“*, *„Starte die drei Specs mit der höchsten Priorität und sag mir Bescheid, wenn sie fertig sind“*. Er erledigt die Arbeit, indem er Specrails' eigene Werkzeuge aufruft — dieselben, die der [MCP-Server](mcp-server) bereitstellt — während du das Dashboard dahinter live aktualisieren siehst.

> **Nicht mit den Pipeline-Agenten zu verwechseln.** Der Abschnitt *Agenten* (Architect → Developer → Reviewer) geht darum, *wie ein Rail eine Spec umsetzt*. Der **Agent Chat** ist ein einzelner Assistent, der *die App selbst bedient*. Zwei verschiedene Dinge, dasselbe Wort.

## So öffnest du ihn

Am unteren Rand des Fensters schwebt eine **Blase** — klicke sie an, um das Panel zu öffnen, oder drücke von überall aus **⌘⇧A** (**Ctrl+Shift+A** unter Windows/Linux). Das Panel ist ein echtes Fenster, das du verschieben, in der Größe ändern, maximieren und wieder in die Blase ablegen kannst; es merkt sich, wo du es zuletzt hattest.

Es ist **bewusst nicht-modal**: Das Dashboard dahinter bleibt lebendig, sodass du in Echtzeit siehst, wenn der Agent ein Rail startet oder eine Spec erstellt — du blickst nicht auf einen eingefrorenen Bildschirm.

## Markierten Text wiederverwenden

Markiere Text in einem Missionsgespräch, um sein Kontextmenü zu öffnen.

**Dazu fragen** öffnet ein Nebengespräch über die Auswahl, wie eine kurze Zwischenfrage. Tippe eine Frage ein oder drücke bei leerem Feld Enter, um den Text im Kontext dieser Mission erklären zu lassen. Die Antwort nutzt das bisherige Gespräch der Mission, und du kannst Folgefragen stellen. Nichts wird gespeichert: Die Mission, ihr Eingabefeld und ihre Agentensitzung bleiben unberührt, und das Schließen des Fensters verwirft das Nebengespräch. Die Fußzeile nennt das Modell, das geantwortet hat.

**Zur Mission hinzufügen**
schickt sie an dieselbe Mission, über ihre normale Warteschlange, falls sie beschäftigt ist, und behält
deinen unfertigen Entwurf im Eingabefeld.

**Separate Mission starten** bietet **Von vorne** (nur die Auswahl) und
**Mit Kontext · Fork** (inklusive Verlauf und seiner Anhänge bis zur letzten Nachricht,
die die Auswahl abdeckt). Beide fügen einen geteilten Bereich hinzu, behalten die bestehenden
Bereiche und legen den markierten Text zum Bearbeiten ins neue Eingabefeld. Drücke Enter,
wenn du bereit bist; das Öffnen der Mission sendet nichts. Der Fork nutzt eine eigene
Agentensitzung und Kopien der Dateien und zeigt den Titel der ursprünglichen Mission.
Übernommene Karten sind schreibgeschützte Aufzeichnungen; ihre Aktionen werden nicht wiederholt.

Du kannst auch mit der rechten Maustaste auf die Auswahl klicken oder **Shift+F10** drücken. Mit den Pfeiltasten
bewegst du dich durch das Menü, **Escape** schließt es. Markiere abgeschlossene Nachrichten;
Text, der noch gestreamt wird oder in der Warteschlange wartet, ist noch nicht verfügbar.

## Mehrere Missionen nebeneinander {#split-view}

Klicke mit der rechten Maustaste auf eine Mission in der Seitenleiste (oder drücke **Shift+F10** darauf) und wähle **Geteilte Ansicht**, **Rechts öffnen** oder **Unten öffnen**. Die geteilte Ansicht setzt sie neben die Mission, in der du bist, wenn beide Platz haben, sonst darunter. Um eine **neue** Mission neben der aktuellen zu öffnen, nutze den Pfeil neben **New mission** (oder Rechtsklick bzw. gedrückt halten): **Rechts öffnen**, **Unten öffnen** oder, in der Desktop-App, **In neuem Fenster öffnen**. Du kannst die Schaltfläche **New mission** auch auf eine Mission ziehen: Die Hälfte, in der sie sich öffnet, leuchtet auf, und beim Loslassen öffnet sie sich dort (Esc bricht ab). Missionen in der Seitenleiste lassen sich genauso ziehen: Leg eine neben eine Mission, um sie dort zu öffnen, oder auf einen anderen Bereich, um sie zu verschieben (die Mission im Hauptbereich bleibt, wo sie ist). Um eine Mission umzubenennen, wähle **Umbenennen** im selben Menü oder doppelklicke in der Seitenleiste auf ihren Namen: Der Name wird zu einem Feld, in dem alles markiert ist; **Enter** speichert, **Esc** behält den alten Namen, und ein leerer Name stellt den automatischen Titel wieder her.

- **Größe ändern:** Ziehe die Linie zwischen zwei Missionen. Sie rastet in der Mitte ein; ein Doppelklick teilt den Platz gleichmäßig. Ist die Linie fokussiert, verschieben die Pfeiltasten sie (Shift für größere Schritte), Pos1 zentriert sie.
- **Bereichslayout-Menü** (die Spalten-Schaltfläche im Kopf jeder Mission): eine weitere Mission rechts oder unten öffnen, die Mission nach links, rechts, oben oder unten verschieben, mit einer anderen tauschen, maximieren, alle Missionen angleichen oder schließen. Optionen, die eine Mission zu klein machen würden (unter etwa 360 × 240 px), sind deaktiviert.
- **Tastenkürzel:** **⌥⌘]** / **⌥⌘[** nächste oder vorherige Mission, **⌘⇧↵** maximieren oder wiederherstellen, **⌥⌘=** angleichen, **⌥⌘W** die aktuelle Mission schließen (unter Windows/Linux Strg+Alt statt ⌥⌘ und Strg+Shift+Enter).
- **Kleine Fenster:** Passen die Missionen nicht mehr hinein, werden sie gestapelt: Eine Tab-Leiste oben wählt die angezeigte, die anderen laufen weiter. Der offene Tab trägt die Steuerelemente der Mission (Teilen, Schließen und das ⋮-Menü) neben ihrem Namen, und ein Doppelklick auf einen Tab benennt die Mission um; wird das Fenster wieder breiter, kehren sie in den Kopf jeder Mission zurück.

Das Layout und seine Größen bleiben in diesem Fenster über Neustarts erhalten; archivierte oder gelöschte Missionen werden ausgelassen. Das Schließen eines Bereichs stoppt oder löscht die Mission nie.

Schreibt der Agent, während du weg bist (App im Hintergrund oder eine andere Mission offen), markiert eine Linie **Neu**, wo er angefangen hat; sie bleibt beim Lesen und verschwindet, sobald du in dieser Mission schreibst.

## Wie voll der Kontext ist {#context-ring}

Ein kleiner Ring neben dem Nachrichtenfeld zeigt, wie viel vom Kontextfenster der Mission die Anbietersitzung belegt hat, so wie der Anbieter es meldet. Klicke darauf für die verwendeten Tokens, die Fenstergröße und das Modell. Meldet der Anbieter das Fenster nicht oder hat er den Kontext gerade komprimiert, bleibt der Ring leer und sagt, was unbekannt ist. Anbieter komprimieren den Kontext von selbst, wenn er voll wird.

**Neu beginnen mit Zusammenfassung.** Über das Popover des Rings (der Hauptknopf, sobald der Kontext zu 75 % voll ist) schreibt Specrails eine Zusammenfassung der Mission: Ziel, Entscheidungen, aktueller Stand und nächste Schritte. Deine nächste Nachricht startet dann eine neue Anbietersitzung, die nur diese Zusammenfassung kennt. Das Gespräch bleibt im Verlauf, und eine eingeklappte Zeile **Sitzung erneuert · Zusammenfassung** zeigt, was die neue Sitzung weiß. Specrails fragt vorher nach einer Bestätigung, und die Funktion ist nicht verfügbar, solange ein Durchlauf läuft oder die Mission in Intent ist, das in einer eigenen Sitzung läuft.

## Voraussetzung: der MCP-Server

Der Agent Chat steuert die App über den eingebetteten **Specrails-MCP-Server**, der also aktiv sein muss. Ist er es nicht, öffnet sich das Panel mit einem Ein-Klick-Banner **Specrails MCP aktivieren** — drück drauf und du bist startklar (ohne Neustart). Details findest du unter [Specrails von jeder KI aus steuern](mcp-server); es wird nichts installiert, alles läuft lokal auf deinem Rechner.

## Auswählen, woran er arbeitet

Die Kopfzeile hat einen **Projekt-Selektor**. Wähle ein Projekt aus, und alles, was du fragst, bezieht sich darauf — *„Starte die mit hoher Priorität“* wird gegen dieses Projekt aufgelöst. Belässt du ihn auf **Start**, arbeitet der Agent über dein gesamtes Setup hinweg: Er kann Projekte auflisten oder anlegen und Fragen beantworten, die alles umfassen. Fragst du auf Start etwas Projektspezifisches, fragt er dich nach dem Projekt (oder bietet an, eins anzulegen), statt zu raten.

Ein Projekt hier auszuwählen **verschiebt** dein Dashboard **nicht** — das Ziel des Agenten und das, was du gerade ansiehst, sind unabhängig voneinander.

## Berechtigungsstufen — du hältst die Leine

Der Agent kann die ganze App anfassen, also entscheidest du, wie viel Freiheit er hat — über eine **Stufe**, die du live mit **Shift+Tab** änderst (derselbe Zyklus wie in Claude Code). Jede Stufe schließt alles darunter mit ein:

| Stufe | Was er tun kann |
|---|---|
| 👀 **Beobachten** | Nur lesen — Projekte, Specs, Jobs, Analytics auflisten und einsehen. Nichts ändert sich. |
| ✍️ **Bearbeiten** | Das Obige **+** erstellen und bearbeiten (Specs, Einstellungen, Rail-Konfiguration) — umkehrbare Änderungen. |
| ⚡ **Ausführen** | Das Obige **+** KI-Arbeit starten, die **Geld kostet** (Rails, Spec-Generierung). |
| 🔥 **Autonom** | Das Obige **+** Dinge löschen und stoppen — unumkehrbare Aktionen. |

Beginne bei **Beobachten** und erhöhe die Stufe erst, wenn der Agent handeln soll. Versucht er etwas oberhalb der aktuellen Stufe, hält er an und sagt dir genau, welche Stufe du einschalten musst — er umgeht die Grenze nie. Das ist getrennt von den Einstellungen ▸ MCP-Stufen, die *externe* Assistenten regeln; die Stufe hier gilt nur für diesen app-internen Agenten.

Die Stufe **auf Autonom** zu erhöhen passiert nie mit einem bloßen Tastendruck: Shift+Tab von Ausführen aus zeigt einen Hinweis mit **Zu Autonom wechseln**, und ein weiteres Shift+Tab springt stattdessen zurück zu Beobachten. Senken geht immer sofort.

## Ein paar Dinge, die du fragen kannst

Sobald du auf **Ausführen** bist, probier:

> *„Liste jede To-do-Spec im API-Projekt auf, starte dann die drei mit der höchsten Priorität auf separaten Rails und behalte sie im Auge.“*
>
> *„Wie viel habe ich diese Woche ausgegeben, aufgeschlüsselt nach Projekt?“*
>
> *„Erstelle eine Spec für einen Dark-Mode-Umschalter im Web-Projekt, mit Contract Layer.“*
>
> *„Im letzten Batch ist etwas schiefgegangen — finde die fehlgeschlagenen Jobs und fasse zusammen, warum.“*

Antworten strömen flüssig herein und landen bereits formatiert (Überschriften, Tabellen, Listen), jede mit einem kleinen **Kopieren**-Button. Ein Status-Chip unten zeigt, was der Agent gerade tut — *Denkt nach…*, *MCP · jobs*, *Terminal* — sodass du seinen Zustand immer kennst.

Codeblöcke zeigen ihre Sprache und haben einen eigenen **Kopieren**-Button. Scrollst du nach oben, während der Agent noch schreibt, erscheint über dem Feld die Pille **Neue Nachrichten** – ein Klick bringt dich zur neuesten Antwort zurück.

## Praktische Feinheiten

- **Klicke an, was er erwähnt.** In einer an ein Projekt gepinnten Mission sind Spec-Nummern (`#12`) und Job-/Run-Ids in den Antworten des Agenten klickbare Chips — eine Spec öffnet das Detail-Modal des Boards, eine Job-Id die Live-Job-Ansicht. Existiert die Referenz nicht mehr, erscheint ein dezenter „nicht gefunden“-Hinweis.
- **Ein Streifen für deine Läufe.** Startet der Agent Arbeit, verfolgt sie ein einziger Streifen direkt über dem Eingabefeld: was der Lauf gerade tut, in klaren Worten („Spec wird aus deinen Änderungen geschrieben“), wie viele Läufe fertig sind, die Zeit und die bisher echten Kosten (`—`, bis der Anbieter abrechnet). Braucht ein Lauf dich (PR erstellen, erneut versuchen, zurück zum Intent), sagt der Streifen das mit Symbol und Worten und bietet genau diese eine Aktion an; ein Klick auf den Streifen öffnet die vollständige Karte des Laufs direkt darüber (Esc schließt sie). Bei mehreren Läufen zeigt der Streifen zuerst den, der dich braucht, und einen kleinen Umschalter („Rail 1 · Rail 2 · +1“). Die Unterhaltung behält nur, was passiert ist („Auf Rail 1 gestartet“, „Rail 1 fehlgeschlagen: …“, „Ausgeliefert: PR #812“), und jede Zeile öffnet ihren Lauf. Missionen, die auf deine Entscheidung warten, zeigen in der Missionsliste einen Punkt. Aktionen, die einen neuen kostenpflichtigen Lauf starten (**Neu starten**, **Wiederherstellen und erneut versuchen**) oder die andere sehen (PR erstellen, Veröffentlichen), löst der Streifen nie selbst aus: Er öffnet die Karte mit dem Fokus auf diesem Knopf, damit du dort bestätigen kannst.
- **Der Streifen per Tastatur.** **⌥R** (**Alt+R** unter Windows/Linux) springt vom Nachrichtenfeld zum Streifen der Mission, in der du bist; erneut gedrückt blendet es die Details des Laufs ein oder aus, und **Esc** bringt dich dorthin zurück, wo du warst. Außerhalb eines Textfelds wechseln **⌥[** und **⌥]** zwischen den Läufen. Solange der Streifen den Fokus hat, pausiert oder setzt **P** einen Intent fort und **H** übergibt ihn; anderswo bewirken diese Buchstaben nichts. Drücke **?** für die vollständige Liste.
- **Dem Arbeitsplan folgen.** Während der Agent arbeitet, öffnet die Schaltfläche **Plan** seinen **Arbeitsplan**: was er sich vorgenommen hat und wo er gerade steht. Er folgt live der eigenen Aufgabenliste des Agenten, Schritt für Schritt (Claudes Aufgabenliste, der Plan von Codex).
- **Prompt-Verlauf.** Ist das Feld leer, drücke **↑**/**↓**, um durch deine früheren Fragen zu blättern (beim Scrollen abgedunkelt dargestellt); tippe los, um sie zu bearbeiten, oder drücke Enter zum Senden.
- **Warteschlange bearbeiten.** Mehr geschickt, während der Agent beschäftigt war? Solange Nachrichten eingereiht sind, blättert **↑**/**↓** durch *diese*: Das Feld zeigt die ausgewählte, du bearbeitest sie an Ort und Stelle, und **Enter speichert sie zurück in die Warteschlange** (Esc bricht ab; dein ungesendeter Entwurf kommt unverändert zurück).
- **Antworte per Taste.** Bietet der Agent Optionen an, trägt jeder Chip eine Zahl: Drücke bei leerem Feld **⌥1**…**⌥9** (**Alt+1**…**Alt+9** unter Windows/Linux), um eine zu wählen.
- **Gelöschte Nachricht in der Warteschlange zurückholen.** Nach dem Löschen erscheint ein paar Sekunden lang **Rückgängig**; damit kommt die Nachricht zurück in die Warteschlange.
- **Minimieren, nicht verlieren.** Klicke auf das ✕, um das Panel zurück in die Blase abzulegen — die Unterhaltung läuft weiter. Öffne es wieder und du landest bei der neuesten Nachricht; nichts muss neu getippt werden.
- **Neue Unterhaltung.** Der **+**-Button startet einen sauberen Thread; der Verlauf lebt app-weit, oberhalb jedes einzelnen Projekts.
- **Missionen wechseln und archivieren.** Der Missions-Selektor neben der Projektauswahl zeigt Unterhaltungen von neu nach alt, laufende Agenten und wartende Nachrichten; ab neun Missionen gibt es eine Suche. **Archivieren** bewahrt eine abgeschlossene Mission samt Verlauf ohne Ablaufdatum; laufende Arbeit muss zuerst enden. Archivierte Missionen sind schreibgeschützt. **Wiederherstellen** erlaubt neue Nachrichten. Nur archivierte Missionen lassen sich mit **Löschen** und Bestätigung für 30 Tage nach **Zuletzt gelöscht** verschieben. **Rückgängig** (oder **⌘Z**) bringt sie ins Archiv zurück.

In der ausgeklappten Missions-Seitenleiste öffnet das Filtersymbol neben **Projekte** drei Optionen: **Alle** (alle nicht archivierten Missionen, Standard), **Aktiv** (nur Missionen, die gerade arbeiten) und **Archiviert**. Die Wahl gilt für Favoriten, Nicht zugeordnet und alle Projekte zusammen und bleibt nach dem Neuladen erhalten. Solange **Aktiv** oder **Archiviert** gewählt ist, bleibt das Symbol mit einem Punkt hervorgehoben, damit du immer siehst, dass die Liste gefiltert ist.

Lieblingsmissionen gehören zur Mission, nicht zu einem Fenster: Alle Specrails-Fenster, die Companion-App und das MCP sehen und ändern dieselben Favoriten.

- **Eine Mission von überall finden.** Drücke **⌘K** (oder den **Suchen**-Button in der Seitenleiste im Agent-Modus) und tippe irgendein Fragment, an das du dich erinnerst — ein Wort aus dem Titel *oder* aus dem, was darin gesagt wurde. Missionen treffen sofort per Titel aus dem Speicher, einen Herzschlag später kommen die Inhaltstreffer mit hervorgehobener Passage dazu, plus angepinntes Projekt und letzte Aktivität. Im Agent-Modus sind Missionen die erste Gruppe; auf dem Board stehen sie direkt nach den Projekten. Enter öffnet die Mission.

## Launch-Karten und Run-Karten

- **Der Agent schlägt vor, du drückst Play.** Bitte ihn, Specs auf ein Rail zu legen („bereite #12 und #14 auf einem Rail vor“), und statt es zu beschreiben, gibt er dir eine **Launch-Karte**: das Rail (oder ein neues), die Specs, Engine, Modell, Aufwand, Profil, Loop, optional Ziel-PR und Basis-Branch — alles mit seiner Empfehlung vorausgefüllt und alles editierbar. Ändere, was du willst, und drücke **Play**. Sagst du „starte es jetzt“, startet er direkt.
- **Eine Karte begleitet den Run.** Nach Play friert der Vorschlag als „Gestartet → Rail N“ ein und eine **Run-Karte** übernimmt: Status, verstrichene Zeit, was die Pipeline gerade tut, Log-Button und Stopp. Ist die Arbeit bereit zur Prüfung, wird dieselbe Karte zur bekannten PR-Karte (PR erstellen, lokal integrieren, verwerfen).
- **Fehler melden sich.** Schlägt ein Run fehl oder bleibt er hängen, zeigt die Karte den Grund im Klartext und bietet die echten Optionen — Fortsetzen, Wiederherstellen, Freigeben, Neu starten, Verwerfen — und der Agent postet ein kurzes Briefing, was passiert ist und was er empfiehlt. Er setzt nie von allein fort oder startet neu; du entscheidest über die Karte.
- **Ohne Git keine PR-Phase.** Ein Projekt ohne Git-Repository (oder ohne Commits) bekommt trotzdem eine Run-Karte — Fortschritt, Log, Fehler und Wiederherstellung —, aber es gibt keinen Branch und keinen PR-Schritt; die Karte sagt das.
- **`@rail-N`.** Tippe `@` und wähle ein Rail, um es in deiner Nachricht zu referenzieren, mit seinen Specs und ob es frei, belegt oder in Entscheidung ist.

## Sub-Agenten

Manche Anbieter können Teile einer Aufgabe an **Sub-Agenten** abgeben – Helfer, die parallel arbeiten und weitermachen, nachdem der Agent geantwortet hat. Sub-Agenten sind **standardmäßig an**; schalte sie pro Projekt aus, wenn du die Kosten niedrig halten willst, denn sie vervielfachen die Kosten einer Anfrage.

- **Pro Projekt ausschalten.** Öffne in den Projekteinstellungen den Bereich **Sub-Agenten** und deaktiviere **Sub-Agenten in diesem Projekt erlauben**. Das gilt für Missionen, Explore und Verfeinerungen dieses Projekts; Implement-Pipelines sind nie betroffen. Missionen ohne Projekt folgen **Einstellungen → KI-Anbieter → Sub-Agenten in Missionen ohne Projekt erlauben**.
- **Wähle, wer sie ausführt.** Unter **Sub-Agenten ausführen mit** lässt die Standardoption **Wie der Missions-Agent** das CLI der Mission sie nativ starten: am schnellsten, und sie teilen dessen Prompt-Cache. Wähle stattdessen Anbieter, Modell und Aufwand, um Anbieter zu kombinieren – etwa eine Codex-Mission mit Claude-Sub-Agenten. Missionen, die bereits diesen Anbieter nutzen, bleiben mit diesem Modell nativ; bei einem anderen Anbieter startet Specrails jeden Sub-Agenten selbst, was kälter startet und mehr kosten kann, dir aber mehr Kontrolle gibt und die echten Kosten jedes einzelnen zeigt. Specrails fragt vor dem Wechsel nach einer Bestätigung, und diese Sub-Agenten tragen in der Mission ein Anbieter-Badge.
- **Bei der Arbeit zusehen.** Die von einer Antwort gestarteten Agenten erscheinen als eine kompakte Zeile unter dieser Antwort. Sie bleibt offen, solange sie arbeiten, und klappt sich zu einer Zusammenfassung mit Gesamtzeit und Tokens zusammen, sobald alle fertig sind. Klappe eine Zeile auf, um Ergebnis und Kosten zu lesen oder die Aktivität live zu verfolgen. Jeder Start bleibt an seiner Stelle im Gespräch, spätere Starts vermischen sich also nie mit früheren. Stoppe einen laufenden Agenten in seiner Zeile oder alle über die Zeile.
- **Der Agent macht selbst weiter.** Wenn Hintergrund-Agenten fertig sind, setzt der Agent fort und berichtet, was sie gefunden haben – markiert mit *Nach Hintergrund-Agenten fortgesetzt*.
- **Die Einstellung zu ändern ist sicher.** Eine Mission mit laufenden Agenten übernimmt die Änderung, sobald diese fertig sind; sie sagt es dir und bietet **Agenten stoppen und jetzt übernehmen** an.
- **Nichts startet heimlich neu.** Durch einen Neustart unterbrochene Agenten bleiben als unterbrochen markiert; **Neu starten** entwirft nur eine Nachricht, die den Agenten bittet, diese Arbeit erneut zu erledigen.

## Konnektoren in Missionen {#connectors}

Missionen können die Konnektoren und MCP-Server nutzen, die du bei jedem Anbieter bereits eingerichtet hast: deine **claude.ai-Kontokonnektoren** (Google Drive, Gmail…) und die Server aus `~/.claude.json`, wenn die Mission auf Claude läuft, die Server aus `~/.codex/config.toml` auf Codex und die Gemini-Server auf Gemini. Unter **Einstellungen → KI-Anbieter → Konnektoren in Missionen** siehst du sie, nach Anbieter gruppiert.

- **Alles ist zunächst aktiv.** Auch ein später hinzugefügter Konnektor. Schalte die aus, die deine Missionen nicht brauchen: Jeder kann jeder Anfrage Tausende Tokens hinzufügen.
- **Größen.** **Größen messen** startet jeden lokalen MCP-Server einmal und zeigt, wie viele Werkzeuge er hat und wie viele Tokens ihre Definitionen ungefähr belegen. Claude sendet diese Definitionen bei jeder Anfrage vollständig; Codex lädt sie erst, wenn der Agent ein Werkzeug nachschlägt, daher kostet ein Konnektor auf Codex fast nichts, bis er benutzt wird.
- **Das Specrails-MCP wird nie doppelt geladen.** Führt die Konfiguration eines Anbieters auch den Specrails-Server, wird er als immer ausgeschlossen angezeigt: Die Mission hat bereits ihren eigenen.
- **Manche Zeilen lassen sich nicht umschalten.** Ein in der Anbieter-Konfiguration ausgeschalteter Server bleibt aus; ein über **Externe MCP-Server** hinzugefügter folgt dieser Einstellung; Kimi lädt seine Server selbst.
- **Deine eigenen Claude-MCP-Server warten auf die Werkzeugsuche.** Claude-Missionen laden die Server aus `~/.claude.json` noch nicht: Ohne Werkzeugladen bei Bedarf würde ein großer Server (manche haben Hunderte Werkzeuge) den Kontext füllen. Sie werden geladen, sobald Claude Werkzeuge bei Bedarf nachschlagen kann.
- **Eine Änderung gilt ab dem nächsten Zug.** Dieser Zug baut den Prompt-Cache des Anbieters einmal neu auf und kostet daher etwas mehr. **Aktualisieren** liest die Anbieter-Konfigurationen neu.

## Ein paar Dinge, die du wissen solltest

- **Ausführen und Autonom kosten Geld**, weil sie KI laufen lassen. Der Agent hebt kostenverursachende Aktionen hervor, bevor er sie ausführt; belasse die Stufe bei Beobachten oder Bearbeiten, wenn du nur schauen und aufräumen willst.
- **Der Agent gilt app-weit**, nicht an das gerade geöffnete Projekt gebunden — deshalb hat er seinen eigenen Selektor, und sein Verlauf ist nicht pro Projekt.
- **Er ist nur so fähig, wie es der MCP zulässt.** Wenn ein ganzer Bereich gesperrt scheint, prüfe, ob der MCP-Server aktiviert ist.
