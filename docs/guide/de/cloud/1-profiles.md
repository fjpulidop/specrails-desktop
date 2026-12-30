# Cloud-Profile {#cloud-profiles}

Ein Cloud-Profil hält die Projekte, die du auswählst, auf allen deinen Computern auf demselben Stand, und du kannst sie vom Telefon aus verfolgen. Es ist freiwillig: Ohne eines braucht Specrails kein Konto, und deine Projekte bleiben auf diesem Computer.

## Wählen, welche Projekte du siehst

Das Menü links in der Titelleiste zeigt sie nach Profil:

- **Lokal**: die Projekte, die nur auf diesem Computer sind.
- **Deine Cloud-Profile**, mit ihrem Namen. Jedes fasst Projekte zusammen, die zusammengehören, etwa die von der Arbeit, von zu Hause oder von einem Kunden.
- **Alle**: alle Projekte auf einmal.

Unter jedem Profil steht sein Stand: **Aktuell**, **Wird aktualisiert**, **Keine Verbindung** oder **Braucht deine Aufmerksamkeit**.

## Was in die Cloud geht und was nicht {#what-travels}

Specrails Cloud bewahrt eine Kopie dessen auf, was in deinen Profilen ist. Sie wird auf deinem Computer verschlüsselt, bevor sie ihn verlässt, und nur die Computer und Telefone, die du hereinlässt, können sie lesen. Der Server kann es nicht.

Was mitgeht, für jedes Projekt, das du in ein Profil legst:

- Sein Name und die Adresse seiner Repositorys, damit ein anderer Computer es öffnen kann.
- Seine Specs und Ketten, mit ihrem Verlauf und dem Stand jedes Baus.
- Seine Missionen, mit allem, was darin gesagt wurde, ihrer Zeit und ihren Ausgaben.
- Seine Einstellungen, Regeln und Anweisungen. Alles geht so mit, wie es geschrieben ist, auch Prüfbefehle und Nachrichten: Schreib keine Geheimnisse hinein.
- Was jeder Computer darin ausgibt, nach Tagen summiert.

Auch deine App-Einstellungen gehen mit, etwa Design, Sprache und Ausgabenlimits.

Was nicht mitgeht:

- **Dein Code.** Er liegt in deinem Repository und kommt mit Git von einem Computer zum anderen, wie immer. Was eine Mission daraus zitiert, geht mit ihren Nachrichten mit.
- **Deine Schlüssel und Anmeldungen** bei Claude, Codex und den anderen Anbietern und die Werte von Umgebungsvariablen. Nur die Namen der Variablen gehen mit.
- **Angehängte Dateien.** Von denen einer Mission sehen die anderen Computer die Namen, von denen einer Spec nichts. Das Telefon kann die Bilder einer Mission anfordern: Der Computer, der sie hat, schickt sie verschlüsselt, und sie werden aus der Cloud gelöscht, sobald sie ankommen, spätestens nach einer Stunde.
- **Was deine Prüfungen und Nachweise ausgeben.** Die anderen Computer sehen, ob sie bestanden haben.
- **Projekte unter Lokal** und Missionen ohne Projekt.

## Anfangen

1. Öffne **Einstellungen ▸ Profile** und wähle **Mit GitHub anmelden**. Dein Browser öffnet sich, um das abzuschließen. GitHub sagt Specrails nur, wer du bist: Zugriff auf deine Repositorys bekommt es dadurch nicht.
2. Wähle **Neues Profil…** und gib ihm einen Namen.
3. Wähle im neuen Profil **Projekt hierher verschieben…**. Das Fenster sagt, was mitgeht und was bleibt. **Ins Profil verschieben** legt es dort ab.
4. Erstelle deinen Wiederherstellungscode, wie der nächste Abschnitt erklärt.

Specrails Cloud ist noch nicht für alle offen: Vorerst können sich nur eingeladene GitHub-Konten anmelden. Ist deines nicht eingeladen, sagt Specrails es dir und arbeitet auf diesem Computer weiter wie bisher.

## Einen Wiederherstellungscode aufbewahren {#recovery-code}

Wähle in **Einstellungen ▸ Profile** unter **Wiederherstellungscode** die Schaltfläche **Code erstellen**. Bewahre ihn dort auf, wo deine Passwörter sind, und wähle dann **Ich habe ihn aufbewahrt**: Danach wird er nicht mehr angezeigt.

Der Code öffnet deine Profile auf einem neuen Computer, wenn du alle anderen verlierst. Ohne ihn, und wenn dir keiner deiner Computer bleibt, kann sie dort niemand öffnen, auch wir nicht.

## Einen weiteren Computer hinzufügen {#second-computer}

1. Öffne auf dem neuen Computer **Einstellungen ▸ Profile** und melde dich mit demselben GitHub-Konto an. Er zeigt ein paar Buchstaben.
2. Öffne auf einem Computer, der schon dabei ist, **Einstellungen ▸ Profile**. Unter **Ein Computer möchte herein** stehen ebenfalls Buchstaben.
3. Vergleiche sie. Sind sie gleich, wähle **Sie sind gleich** auf dem neuen Computer und dann **Sie sind gleich: hereinlassen** auf dem anderen. Sind sie es nicht, mach nicht weiter: Jemand könnte sich dazwischengeschaltet haben.

Wenn du keinen anderen Computer mehr hast, wähle **Wiederherstellungscode verwenden** auf dem neuen und gib deinen Code ein.

Der neue Computer hat jetzt deine Profile: Er kann sie alle lesen und ändern. Die nächste Seite erklärt, wie du [ihre Projekte dort öffnest](2-several-computers.md).

## Gut zu wissen

- **In der Cloud wird nichts gebaut.** Deine Agenten arbeiten weiter auf deinen Computern, mit deinen eigenen Anbietern. Ein Computer, der aus ist, schläft oder auf dem Specrails geschlossen ist, baut nichts.
- **Deine Ordner bleiben, wo sie sind.** Ein Projekt in ein Profil zu verschieben bewegt keine Datei deines Codes.
- **Ein Profil gehört nur dir.** Es verbindet deine eigenen Computer und Telefone. Mit anderen Menschen teilt es kein Projekt: Das geht weiterhin über Git.
- **Der Platz ist begrenzt**: 20 Profile, 20 Computer und 5 Telefone, mit 50 MB pro Profil und 100 MB insgesamt. Passen nicht alle Missionen eines Projekts hinein, bleiben die, in denen am längsten nichts gesagt wurde, auf ihrem Computer, und Specrails sagt es dir.
