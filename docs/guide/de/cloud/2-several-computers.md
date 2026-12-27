# Von mehreren Computern aus arbeiten {#several-computers}

Die Computer, die du hereinlässt, haben in einem Profil dieselben Projekte. Was du auf einem machst, erscheint auf den anderen innerhalb von Sekunden, solange Specrails dort offen ist, und was du auf einem begonnen hast, kann auf einem anderen weitergehen.

## Die Projekte auf diesem Computer öffnen {#open-projects}

Wähle das Profil in der Titelleiste. In der Seitenleiste steht bei einem Projekt, das noch nicht auf diesem Computer ist, **Hier öffnen…**. Sag, wie:

- **Klonen**: Specrails klont sein Repository von GitHub, mit den Git-Zugangsdaten dieses Computers.
- **Ordner verwenden**: Du hast schon eine Kopie desselben Repositorys.
- **Projekt verwenden**: Es ist auf diesem Computer schon in Specrails. Seine Specs und Missionen kommen zu denen in der Cloud.

**Alle hier öffnen…** öffnet das ganze Profil. Specrails nutzt, was dieser Computer schon hat, klont den Rest nacheinander und überlässt dir, was es nicht kann, etwa ein Repository, das nicht auf GitHub liegt. Es geht weiter, auch wenn du das Fenster schließt.

Wähle dann **Was auf diesem Computer fehlt**, im Menü des Profils in **Einstellungen ▸ Profile**. Dort stehen die Programme, Anmeldungen, Umgebungsvariablen und Repositorys, die diese Projekte brauchen.

## Sehen, was die anderen tun

- **Eine Spec oder eine Kette** sagt, welcher Computer sie baut, und eine Spec auch, bei welchem Schritt sie ist.
- **Eine Mission** sagt, welcher Computer sie hat und wie lange ihr Agent schon arbeitet. Du kannst sie hier mitlesen, während sie wächst: Was der Agent sagt, kommt etwa einmal pro Minute an.
- **Was dort auf dich wartet**, siehst du in der Spec oder der Mission. Du beantwortest es dort oder von diesem Computer aus, wenn der andere [Aufträge von hier annimmt](3-ask-another-computer.md).

## Hier weitermachen {#continue-here}

Immer nur ein Computer baut eine Spec oder schreibt in einer Mission. Um auf diesem damit weiterzumachen, öffne sie und wähle **Hier weitermachen**. Der andere Computer hört auf, sobald er davon erfährt.

Um den Computer selbst zu wählen, öffne das Menü mit seinem Namen in dem Feld, in dem du schreibst. Bei einer neuen Mission steht dort, wo sie beginnt; bei einer offenen bringt die Wahl eines anderen Computers sie dorthin. Der andere muss eingeschaltet sein und [Aufträge](3-ask-another-computer.md) von diesem annehmen. Auf dem Telefon steht dasselbe Menü links vom Projekt, und in einer offenen Mission erscheint es, wenn du auf ihren Titel tippst. Dateien, die du hier anhängst, gehen nicht mit einer Mission, die auf einem anderen Computer beginnt.

- **Eine Spec**, die gerade gebaut wurde, wartet hier gestoppt, bis du sie startest. Sie beginnt mit dem, was schon geliefert war, oder, wenn es nichts gab, mit dem Branch des Projekts. Nicht gelieferte Arbeit bleibt auf dem anderen Computer.
- **Eine Spec aus einer Kette** kommt mit der ganzen Kette, die wartet, bis du sie wieder startest.
- **Eine Mission** geht mit ihren Nachrichten weiter. Der Agent hier weiß, was gesagt wurde, nicht, was sich der andere darüber hinaus gemerkt hat, und Änderungen, die nicht ins Repository gepusht wurden, bleiben dort.
- **Eine Mission, die gerade eine Spec baut**, kommt mit dieser Spec. Specrails sagt es dir, bevor du Ja sagst.

## Zwischen zwei Änderungen entscheiden {#conflicts}

Specrails führt zusammen, was jeder Computer geändert hat. Es fragt dich nur, wenn auf zweien dasselbe geändert wurde: Das Menü zeigt **Braucht deine Aufmerksamkeit**, und **Einstellungen ▸ Profile** zeigt beide Fassungen. Wähle **Diese behalten** oder **Die andere verwenden**. Lässt sich eine nur lesen, kopiere, was du brauchst, und wähle **Schließen**.

Haben zwei Computer zwei Specs dieselbe Nummer gegeben, bekommt eine davon eine neue, und du erfährst es.

## Ohne Verbindung {#offline}

Erreicht dieser Computer die Cloud nicht, arbeitest du weiter. Was du änderst, wartet hier und geht hoch, sobald die Verbindung wieder da ist, und ein Bau, der schon begonnen hat, läuft weiter.

Eine Verbindung brauchst du dagegen, um einen Bau zu starten, zu liefern, zu mergen und hier mit dem weiterzumachen, was ein anderer Computer hat.

## Was sie ausgeben {#spending}

Hat ein anderer Computer etwas ausgegeben, zählen die **Analysen** alles zusammen und zeigen unter der Summe, wie viel jeder ausgegeben hat. Wähle oben **Alle Computer** oder **Dieser Computer**. Die anderen teilen mit, was sie pro Tag ausgegeben haben, nicht jeden Aufruf. **Top-Specs** und **Alle Aufrufe** zeigen deshalb nur, was dieser Computer getan hat.

Ausgabenlimits gelten für jeden Computer einzeln. Bei einem Tageslimit von 10 Dollar können zwei Computer zusammen 20 ausgeben. Eine Spec, mit der du auf einem anderen weitermachst, hat dort wieder ihr ganzes Limit.

## Gut zu wissen

- **Ein Computer, der aus ist, behält, woran er gearbeitet hat**, und macht weiter, wenn er wieder da ist. Kommt er nicht wieder, [entferne ihn](5-keys-and-account.md#remove): In der [Liste „Offen“](../getting-started/7-the-inbox.md) der anderen steht dann **Niemand baut mehr daran**, und du kannst weitermachen.
- **Aktualisiere Specrails auf allen.** Auf einem Computer mit einer älteren Version lässt sich ein Profil, das eine neuere geschrieben hat, nur lesen, nicht ändern.
- **Befehle warten auf dein Ja.** Eine Prüfung oder ein Nachweis von einem anderen Computer läuft auf diesem erst, wenn du den Befehl akzeptierst, in **Projekteinstellungen ▸ Prüfbefehle** oder beim Starten der Spec.
- **Gelöscht wird auf allen.** Eine Spec oder eine Mission, die du löschst, liegt danach auf jedem Computer unter **Zuletzt gelöscht**.
