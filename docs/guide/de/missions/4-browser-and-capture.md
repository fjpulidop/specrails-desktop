# Durchsuchen, aufnehmen und annotieren

Nutze den Missionsbrowser, um die Anwendung zu prüfen, die du baust, und dem Agenten konkreten visuellen Kontext zu geben.

## Die richtige Oberfläche wählen

Die native App nutzt für den Missionsbrowser WebKit unter macOS und WebView2 unter Windows. Browserbasierte Entwicklungs- und Aufnahme-Workflows verwenden eine Oberfläche auf Basis von Playwright. Darstellung, Authentifizierung und Aufnahmefähigkeiten unterscheiden sich zwischen ihnen; eine Browseransicht ist nicht automatisch eine Aufzeichnung deines gesamten Desktops.

Öffne die relevante Seite, wähle den Viewport und warte, bis sie geladen ist. Anmelde-Popups gehören zu dieser Browsersitzung; schließe die Authentifizierung im sichtbaren Popup ab und kehre zur Anwendung zurück. Füge keine Passwörter oder Sitzungstokens in die Mission ein.

## Das Feedback konkret machen

Wähle den relevanten Bereich oder das Element aus und annotiere die Aufnahme im Editor, bevor du sie an die Mission anhängst. Abgeschlossene Auswahlen, auch Aufnahmen in voller Größe, durchlaufen diesen Prüfschritt. Mit Abbrechen verwirfst du die Aufnahme; schlägt das Anhängen fehl, bleibt der Editor geöffnet und du kannst es erneut versuchen, ohne die Annotationen zu verlieren. Erkläre, was falsch ist, was stattdessen passieren soll und wie sich das prüfen lässt. Zum Beispiel: „Bei dieser Breite die Hauptaktion ohne horizontales Scrollen sichtbar halten.“

Schließe eine laufende Aufnahme ab oder brich sie ab, bevor du eine Mission in ein anderes Fenster verschiebst. Die native Übergabe kann ihre Browsersitzung behalten; beim Browser-Fallback muss die Aufnahmeoberfläche eventuell zuerst geschlossen werden. Ein Screenshot belegt, was sichtbar war, nicht, dass sich die Seite korrekt verhält.
