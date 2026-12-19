# Andere Tools per Webhook benachrichtigen

Ein Webhook schickt eine Nachricht an ein anderes Tool, etwa einen Team-Chat oder deine CI, wenn sich eine Spec bewegt. Richte sie unter **Einstellungen ▸ Webhooks** ein.

## Einen hinzufügen

1. Gib die **Webhook-URL** ein.
2. Wähle die Ereignisse: **Spec gestartet** (sie wird gebaut, live oder allein), **Spec geliefert**, **Spec gestoppt**, **Spec geschlossen** und **Spec verworfen**.
3. Füge optional ein Signatur-Geheimnis hinzu. Jede Anfrage wird dann im Header `X-Specrails-Signature` signiert, damit der Empfänger prüfen kann, dass sie von deinem Specrails kommt.
4. Wähle **Webhook hinzufügen** und dann **Test-Ping senden**, um es auszuprobieren.

**Deaktivieren** pausiert einen Webhook, ohne ihn zu entfernen.

## Was er überträgt

Jede Nachricht nennt das Ereignis und die Spec: ihre Nummer und ihren Titel, den Zustand, den sie verlassen hat, und den, den sie erreicht hat, ob sie live oder allein gebaut wird, die Regel, die sie gestoppt hat, und nach der Lieferung ihren Pull Request. Sie enthält nie den Text der Spec, deinen Code oder deine Gespräche. Die Anfragen gehen von deinem Computer aus, die Adresse muss also von dort erreichbar sein.
