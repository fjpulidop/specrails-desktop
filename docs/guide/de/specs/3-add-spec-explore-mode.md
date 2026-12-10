# Eine Spec in Explore formen

Explore ist ein Gespräch mit der KI neben einem Entwurf der Spec. Nutze es, wenn du etwas untersuchen oder entscheiden musst, bevor gebaut wird.

## Das Gespräch beginnen

1. Klicke **Neue Spec** und wähle **Explore**.
2. Beschreibe die Idee, so grob sie ist. **Von einer Website** öffnet eine Webseite und lässt dich einen Teil davon erfassen.
3. Drücke **Weiter**.

Bitte die KI, sich anzusehen, wie die Dinge heute funktionieren, und Optionen zu vergleichen. Beantworte die Fragen, die das Design verändern.

## Wählen, wie viel die KI sieht {#context-scope}

Öffne vor dem Weitermachen die Zeile **Kontext:** und bewege den Regler:

| Stufe | Was die KI lesen kann |
| --- | --- |
| **Minimal** | Nur deine Nachricht. Am schnellsten und günstigsten |
| **Leicht** | Auch deine Specs |
| **Standard** | Auch die OpenSpec-Specs des Projekts |
| **Umfangreich** | Auch den Code des Projekts |
| **Max** | Wie Umfangreich, und fügt beim Speichern einen [Contract Layer](4-drafts-and-contract-layer.md) hinzu |
| **Desktop** | Wie Max, plus die MCP-Server des Projekts und die, die du freigegeben hast |

Jede Stufe kostet mehr; die Zeile zeigt eine Schätzung, wenn es eine gibt. Die **Feinabstimmung** schaltet jede Option von Hand an oder aus. Manche Engines unterstützen nicht alle.

## Den Entwurf bearbeiten

Der Entwurf rechts ändert sich, während ihr sprecht, und du kannst ihn direkt bearbeiten: Titel, Priorität, Repositorys, Labels, Beschreibung, Abnahmekriterien und **Nicht im Umfang**.

Lies ihn vor dem Speichern. Ein Repository lesen zu können heißt nicht, dass die Spec es ändern darf: Nur die im Entwurf ausgewählten Repositorys zählen.

## Speichern

- **Spec erstellen** fügt sie dem Backlog hinzu, oder **Spec aktualisieren**, wenn du eine bestehende bearbeitet hast.
- **Review** zeigt zuerst, was sich ändern wird.
- **Als Entwurf speichern** behält das Gespräch als Entwurfs-Spec. Öffne ihn später mit **Weiter bearbeiten**.
- Minimieren hält das Gespräch griffbereit, ohne eine Spec zu speichern.

Ist sie bereit, lege sie auf [eine Rail](../pipeline/1-rails-and-jobs.md).
