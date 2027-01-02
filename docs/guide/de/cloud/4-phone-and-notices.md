# Dein Telefon über die Cloud {#cloud-phone}

Sind deine Projekte in einem [Cloud-Profil](1-profiles.md), liest Specrails Companion sie auch dann, wenn alle Computer aus sind, und sagt dir Bescheid, wenn ein Agent dich braucht, selbst bei geschlossener App. Du meldest dich einfach an: Es gibt nichts zu koppeln, und du brauchst nicht dasselbe WLAN.

## Anmelden {#sign-in}

1. Öffne auf deinem Telefon [companion.specrails.dev](https://companion.specrails.dev).
2. **Auf einem iPhone oder iPad füge die App zuerst zum Home-Bildschirm hinzu**: Tippe auf „Teilen“, wähle **Zum Home-Bildschirm** und mach mit dem neuen Symbol weiter. Ein Browser-Tab vergisst nach einer Woche ohne Besuch, was er gespeichert hat, und bekommt keine Benachrichtigungen.
3. Wähle **Mit GitHub anmelden**, mit dem Konto, das deine Computer nutzen. Das Telefon zeigt für jeden deiner Computer ein paar Buchstaben.
4. Öffne auf einem Computer **Einstellungen ▸ Profile**. Wähle unter **Ein Telefon möchte herein** die Schaltfläche **Hereinlassen…**. Dort stehen ebenfalls Buchstaben.
5. Sind sie gleich, wähle **Sie sind gleich** auf dem Telefon und dann **Sie sind gleich: hereinlassen** auf dem Computer. Sind sie es nicht, mach nicht weiter: Jemand könnte sich dazwischengeschaltet haben.
6. Lass Specrails auf dem Computer offen, bis deine Projekte auf dem Telefon erscheinen.

Von da an kann das Telefon jedes Projekt und jede Mission aller deiner Profile lesen.

## Was du vom Telefon aus tun kannst

Du liest deine Projekte mit ihren Specs, Ketten und Missionen und siehst, was darin auf dich wartet und was ausgegeben wurde, so wie deine Computer es zuletzt hinterlassen haben. Bricht die Verbindung ab, während die App offen ist, siehst du weiter die letzte Kopie und von wann sie ist. Öffnest du die App ohne Verbindung, zeigt sie nichts an, bis es eine gibt.

Das Telefon kann einem Computer auch Aufträge geben, wenn du es dort erlaubst. Schalte **Darf diesem Computer Aufträge geben** ein, wenn du das Telefon hereinlässt, oder erlaube es dem Telefon später unter **Aufträge von deinen Computern und Telefonen**. Es kann [dieselben Aufträge geben wie ein anderer Computer](3-ask-another-computer.md#what-you-can-ask), und ist der Computer aus, wartet dein Auftrag bis zu einer Stunde auf ihn. Ein Start bricht ab, wenn die Befehle des Projekts dort noch nicht akzeptiert sind: Akzeptiere sie auf dem Computer. Unter **Deine Aufträge** in den Einstellungen der App steht, was aus jedem Auftrag geworden ist.

Solange ein Computer eingeschaltet ist, der Aufträge von diesem Telefon annimmt, kannst du auch eine Spec schreiben oder bearbeiten, eine Mission beginnen und wählen, [auf welchem Computer](2-several-computers.md#continue-here) sie weitergeht. Einen Computer hereinlassen oder entfernen und das Konto löschen geht nur an einem Computer. Du kannst das Telefon auch [mit einem koppeln](../integrations/4-mobile-companion.md) und direkt mit ihm arbeiten.

Solange die App offen ist und ein solcher Computer läuft, finden sich die beiden über die Cloud und sprechen dann direkt miteinander, über eine verschlüsselte Verbindung. Was du verlangst, wird sofort beantwortet, du siehst den Agenten beim Schreiben, und die App zeigt **Live**. Lassen eure Netze das nicht zu oder bricht die Verbindung ab, geht alles über die Cloud weiter, etwas langsamer. Um sich zu finden, fragt jeder einen öffentlichen Server von Cloudflare, welche Internetadresse er hat: Nichts von dir läuft über diesen Server.

## Benachrichtigungen einschalten {#notices}

Geh in der App zu **Einstellungen ▸ Cloud ▸ Benachrichtigungen** und wähle **Benachrichtigungen einschalten**. Dein Telefon bittet dich, sie zu erlauben.

| Benachrichtigung | Wann sie kommt |
| --- | --- |
| **Ein Agent wartet auf dich** | Du sollst etwas auswählen, er fragt dich etwas vor der nächsten Spec eines Plans, er möchte ein Kriterium ändern, seine Arbeit wartet auf deine Freigabe, oder er braucht etwas, das nur du tun kannst |
| **Dein Agent hat dir geantwortet** | Der Agent, dem du von diesem Telefon aus geschrieben hast, ist mit seiner Antwort fertig |
| **Eine Spec wurde gestoppt** | Eine Regel oder ein Fehler hat sie gestoppt. Nicht, wenn du sie selbst stoppst |
| **Eine Spec ist bereit**, **Eine Kette ist bereit** | Sie wurde allein gebaut, sie ist geliefert, und ihre Prüfungen sind bestanden, oder sie hat keine. Eine Kette meldet sich nur einmal, am Ende |
| **Eine Spec endete, ohne ihre Prüfungen zu bestehen** | Sie ist geliefert, aber ihr Limit war aufgebraucht, oder Specrails ist immer wieder gescheitert, und ihre Prüfungen schlagen fehl |
| **Eine Spec hat nach der Lieferung ihr Limit aufgebraucht** | Sie ist geliefert, aber ihr Limit war aufgebraucht, oder Specrails ist immer wieder gescheitert, bevor feststand, ob ihre Prüfungen bestanden sind. Liefen sie noch, sagt dir eine weitere Benachrichtigung, wie sie ausgehen |
| **Ein Computer wurde entfernt** | Du hast einen deiner Computer entfernt. Öffne die App: Bis dahin könnte er noch Benachrichtigungen an dieses Telefon senden |

Tippe auf eine Benachrichtigung, um zu der Mission, der Spec oder der Kette zu kommen, um die es geht. Nimmt der Computer, der sie hat, Aufträge von diesem Telefon an, kannst du dort entscheiden; wenn nicht, kannst du sie nur lesen. Sind es mehr als drei auf einmal, kommen sie als eine, die **Braucht dich** öffnet.

Was nichts von dir verlangt, steht auch dort. Unter **Neuigkeiten** zeigt dieser Bildschirm einen Tag lang die Specs und Ketten, die deine Agenten allein zu Ende gebracht haben, und ihre Antworten auf das, was du von diesem Telefon aus geschrieben hast, auch bei ausgeschalteten Benachrichtigungen.

War die App im Hintergrund offen, holt ein iPhone sie vielleicht nur nach vorn, so wie du sie verlassen hast. Dann sagt dir die App selbst, was du noch nicht gesehen hast. Sobald sie das getan hat, verschwinden die Benachrichtigungen vom Bildschirm des Telefons.

Auf dem Bildschirm, auf dem du sie einschaltest:

- **Was darin steht.** Am Anfang kommen sie **Ohne Namen**: Sie sagen nicht, um welches Projekt oder welche Spec es geht, weil das Telefon sie auch bei gesperrtem Bildschirm zeigt. **Mit Namen** sagen sie es.
- **Wer sie sendet.** Wähle die Computer ab, von denen du nichts hören willst.
- **Mir einen Test senden** prüft, ob sie ankommen.

## Wenn keine Benachrichtigung kommt {#no-notices}

- **Deine Computer senden sie.** Einer, der aus ist, schläft, Specrails Cloud nicht erreicht oder auf dem Specrails geschlossen ist, sendet nichts.
- **Du hast die Buchstaben mit dem Computer nicht verglichen.** Wenn du das Telefon hereinlässt, vergleichst du sie mit einem. Damit ein anderer Benachrichtigungen sendet oder Aufträge annimmt, wähle **Buchstaben vergleichen…** dort in **Einstellungen ▸ Profile**.
- **Sie sind dort ausgeschaltet.** Dort muss **Benachrichtigungen an dieses Telefon senden** eingeschaltet sein, in **Einstellungen ▸ Profile**.
- **Manche Projekte senden keine**: die unter **Lokal** und die, die du dort in **Einstellungen ▸ Benachrichtigungen** ausgeschaltet hast.
- **Es ist von vorher.** Was schon wartete, als du sie eingeschaltet hast, was mehr als sechs Stunden her ist und was seit über einem Tag wartet, wird nicht gemeldet.
- **Du hast die App gerade vor dir.** Dann sagt sie dir selbst, was neu ist. Gleich nachdem du das Telefon weggelegt hast, kann eine Benachrichtigung etwas über eine Minute brauchen.
- **Du hast schon geantwortet.** Was sich am Computer beantworten lässt, wartet eine Minute, bevor das Telefon Bescheid bekommt.
- **Eine Frage in den eigenen Worten des Agenten**, ohne Optionen zur Auswahl, wird nur gemeldet, wenn du ihm von diesem Telefon aus geschrieben hattest.
- **Du hast die App länger nicht geöffnet.** Nach etwa sechs Wochen hören sie auf. Der Bildschirm sagt, bis zu welchem Tag sie kommen.
- **Ein älteres iPhone.** Sie brauchen iOS 16.4 oder neuer.

## Gut zu wissen

- **Zum Anmelden gibt es nur eine Adresse**, companion.specrails.dev. Die App unter specrails.dev/companion-app ist zum Koppeln da.
- **Beide Wege gehen zusammen.** Du kannst dieses Telefon auch mit einem Computer koppeln. Die App zeigt immer nur einen davon, zuerst die direkte Verbindung. Willst du die Kopie aus der Cloud sehen, wähle **Aus der Cloud lesen** unter **Einstellungen ▸ Cloud**.
- **Wenn sich die Schlüssel eines Profils ändern**, zeigt die App nichts davon an, bis einer deiner Computer mit offenem Specrails es neu vorbereitet hat.
- **Abmelden** in den Einstellungen der App löscht alles aus der Cloud vom Telefon. Deine Projekte bleiben, wo sie waren.
- **Wenn du das Telefon verlierst, [entferne es](5-keys-and-account.md#remove).** Wer es entsperrt in der Hand hat, kann deine Projekte lesen und den Computern, die Aufträge von ihm annehmen, welche geben.
