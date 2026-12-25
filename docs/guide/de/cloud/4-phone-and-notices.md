# Dein Telefon über die Cloud {#cloud-phone}

Sind deine Projekte in einem [Cloud-Profil](1-profiles.md), liest Specrails Companion sie auch dann, wenn alle Computer aus sind, und sagt dir Bescheid, wenn ein Agent dich braucht, selbst bei geschlossener App. Du meldest dich einfach an: Es gibt nichts zu koppeln, und du brauchst nicht dasselbe WLAN.

## Anmelden {#sign-in}

1. Öffne auf deinem Telefon [companion.specrails.dev](https://companion.specrails.dev).
2. **Auf einem iPhone oder iPad füge sie zuerst zum Home-Bildschirm hinzu**: Tippe auf „Teilen“, wähle **Zum Home-Bildschirm** und mach mit dem neuen Symbol weiter. Ein Browser-Tab vergisst nach einer Woche ohne Besuch, was er gespeichert hat, und bekommt keine Benachrichtigungen.
3. Wähle **Mit GitHub anmelden**, mit dem Konto, das deine Computer nutzen. Das Telefon zeigt für jeden deiner Computer ein paar Buchstaben.
4. Öffne auf einem Computer **Einstellungen ▸ Profile**. Wähle unter **Ein Telefon möchte herein** die Schaltfläche **Hereinlassen…**. Dort stehen ebenfalls Buchstaben.
5. Sind sie gleich, wähle **Sie sind gleich** auf dem Telefon und dann **Sie sind gleich: hereinlassen** auf dem Computer. Sind sie es nicht, mach nicht weiter: Jemand könnte sich dazwischengeschaltet haben.
6. Lass Specrails auf jenem Computer offen, bis deine Projekte auf dem Telefon erscheinen.

Von da an kann das Telefon jedes Projekt und jede Mission aller deiner Profile lesen.

## Was du vom Telefon aus tun kannst

Du liest deine Projekte mit ihren Specs, Ketten und Missionen und siehst, was darin auf dich wartet und was ausgegeben wurde, so wie deine Computer es zuletzt hinterlassen haben. Ohne Verbindung siehst du die letzte Kopie und von wann sie ist.

Das Telefon kann einem Computer auch Aufträge geben, wenn du es auf jenem Computer erlaubst. Schalte **Darf diesem Computer Aufträge geben** ein, wenn du das Telefon hereinlässt, oder schalte das Telefon später unter **Aufträge von deinen Computern und Telefonen** ein. Es kann [dieselben Aufträge geben wie ein anderer Computer](3-ask-another-computer.md#what-you-can-ask), und ist jener Computer aus, wartet dein Auftrag bis zu einer Stunde auf ihn. **Was du verlangt hast** in den Einstellungen der App sagt, was aus jedem Auftrag geworden ist.

Für alles andere, etwa eine Spec schreiben oder bearbeiten, eine Mission beginnen, mergen oder den Code ansehen, nimm den Computer oder [kopple das Telefon mit ihm](../integrations/4-mobile-companion.md).

## Benachrichtigungen einschalten {#notices}

Geh in der App zu **Einstellungen ▸ Cloud ▸ Benachrichtigungen** und wähle **Benachrichtigungen einschalten**. Dein Telefon bittet dich, sie zu erlauben.

| Benachrichtigung | Wann sie kommt |
| --- | --- |
| **Ein Agent wartet auf dich** | Du sollst etwas auswählen, er möchte ein Kriterium ändern, seine Arbeit wartet auf deine Freigabe, oder er braucht etwas, das nur du tun kannst |
| **Dein Agent hat dir geantwortet** | Der Agent, dem du von diesem Telefon aus geschrieben hast, ist mit seiner Antwort fertig |
| **Eine Spec wurde gestoppt** | Eine Regel oder ein Fehler hat sie gestoppt. Nicht, wenn du sie selbst stoppst |
| **Eine Spec ist bereit**, **Eine Kette ist bereit** | Sie wurde allein gebaut, sie ist geliefert, und ihre Prüfungen bestehen, oder sie hat keine. Eine Kette meldet sich nur einmal, am Ende |
| **Eine Spec endete, ohne ihre Prüfungen zu bestehen** | Sie ist geliefert, aber ihr Limit war aufgebraucht, oder Specrails ist immer wieder gescheitert, und ihre Prüfungen schlagen fehl |
| **Eine Spec hat nach der Lieferung ihr Limit aufgebraucht** | Sie ist geliefert, aber ihr Limit war aufgebraucht, oder Specrails ist immer wieder gescheitert, bevor feststand, ob ihre Prüfungen bestehen. Liefen sie noch, sagt dir eine weitere Benachrichtigung, wie sie ausgehen |
| **Ein Computer wurde entfernt** | Du hast einen deiner Computer entfernt. Öffne die App: Bis dahin könnte er noch Benachrichtigungen an dieses Telefon senden |

Tippe auf eine Benachrichtigung, um zu der Mission, der Spec oder der Kette zu kommen, um die es geht, und entscheide dort. Sind es mehr als drei auf einmal, kommen sie als eine, die **Braucht dich** öffnet.

Was nichts von dir verlangt, steht auch dort. Unter **Neuigkeiten** zeigt dieser Bildschirm einen Tag lang die Specs und Ketten, die deine Agenten allein zu Ende gebracht haben, und ihre Antworten auf das, was du von diesem Telefon aus geschrieben hast, auch bei ausgeschalteten Benachrichtigungen. Wenn nichts auf dich wartet, heißt er im Menü **Posteingang**.

War die App im Hintergrund offen, holt ein iPhone sie vielleicht nur nach vorn, so wie du sie verlassen hast. Dann sagt dir die App selbst, was du noch nicht gesehen hast. Sobald sie das getan hat, verschwinden die Benachrichtigungen vom Bildschirm des Telefons.

Auf dem Bildschirm, auf dem du sie einschaltest:

- **Was darin steht.** Am Anfang kommen sie **Ohne Namen**: Sie sagen nicht, um welches Projekt oder welche Spec es geht, weil das Telefon sie auch bei gesperrtem Bildschirm zeigt. **Mit Namen** sagen sie es.
- **Wer sie sendet.** Schalte die Computer aus, von denen du nichts hören willst.
- **Mir einen Test senden** prüft, ob sie ankommen.

## Wenn keine Benachrichtigung kommt {#no-notices}

- **Deine Computer senden sie.** Einer, der aus ist, schläft, Specrails Cloud nicht erreicht oder auf dem Specrails geschlossen ist, sendet nichts.
- **Du hast die Buchstaben mit jenem Computer nicht verglichen.** Wenn du das Telefon hereinlässt, vergleichst du sie mit einem. Damit ein anderer Benachrichtigungen sendet oder Aufträge annimmt, wähle **Buchstaben vergleichen…** dort in **Einstellungen ▸ Profile**.
- **Sie sind dort ausgeschaltet.** Auf jenem Computer muss **Benachrichtigungen an dieses Telefon senden** eingeschaltet sein, in **Einstellungen ▸ Profile**.
- **Manche Projekte senden keine**: die unter **Lokal** und die, die du in **Einstellungen ▸ Benachrichtigungen** auf jenem Computer ausgeschaltet hast.
- **Du hast schon geantwortet.** Was sich am Computer beantworten lässt, wartet eine Minute, bevor das Telefon Bescheid bekommt.
- **Eine Frage in den eigenen Worten des Agenten**, ohne Optionen zur Auswahl, wird nur gemeldet, wenn du ihm von diesem Telefon aus geschrieben hattest.
- **Du hast die App länger nicht geöffnet.** Nach etwa sechs Wochen hören sie auf. Der Bildschirm sagt, bis zu welchem Tag sie kommen.
- **Ein älteres iPhone.** Sie brauchen iOS 16.4 oder neuer.

## Gut zu wissen

- **Zum Anmelden gibt es nur eine Adresse**, companion.specrails.dev. Die App unter specrails.dev/companion-app ist zum Koppeln da.
- **Beide Wege gehen zusammen.** Du kannst dieses Telefon auch mit einem Computer koppeln. Ein Projekt, das es auf beiden Wegen erreicht, erscheint zweimal, zuerst mit der direkten Verbindung.
- **Abmelden** in den Einstellungen der App löscht alles aus der Cloud vom Telefon. Deine Projekte bleiben, wo sie waren.
- **Wenn du das Telefon verlierst, [entferne es](5-keys-and-account.md#remove).** Wer es entsperrt in der Hand hat, kann deine Projekte lesen und den Computern Aufträge geben, die welche von ihm annehmen.
