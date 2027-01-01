# Le compagnon mobile {#mobile-companion}

Specrails Companion est l'app pour téléphone et tablette de votre Specrails Desktop. Depuis elle, vous suivez et orientez des missions, définissez et enregistrez des Specs, les construisez en direct ou les lancez sur un rail, répondez à ce qui vous attend et surveillez votre dépense. C'est une télécommande pour votre propre Desktop : le travail tourne toujours sur votre ordinateur.

Cette page explique comment l'appairer avec un ordinateur. Vous pouvez aussi [vous connecter par le cloud](../cloud/4-phone-and-notices.md) : il n'y a rien à appairer, l'app lit vos projets même quand tous les ordinateurs sont éteints, et elle vous dit ce qui vous attend même fermée.

## Avant de commencer

- **Utilisez le dernier Specrails Desktop.** L'app a besoin d'un Desktop récent. Avec une version plus ancienne, elle affiche **Mettez à jour Specrails Desktop** : mettez Desktop à jour (**Paramètres ▸ Mises à jour**), puis vérifiez à nouveau.
- **Ouvrez l'app.** Sur votre téléphone, allez sur specrails.dev/companion-app et ajoutez-la à votre écran d'accueil.
- **Vous voulez seulement regarder ?** Ouvrez la démo. Elle contient des données d'exemple et tous les écrans, mais ses actions répondent seulement que la démo sert à regarder.

## Appairer votre téléphone

L'appairage se fait avec deux QR codes, sans rien taper :

1. Sur Desktop, choisissez **Companion** dans la barre de titre (cela ouvre **Paramètres ▸ Mobile**). **Activez** l'accès mobile et choisissez **Appairer le compagnon web**. Un QR code s'affiche.
2. Dans l'app sur votre téléphone, choisissez **Connecter à Desktop** et scannez-le. Le téléphone affiche alors son propre QR code.
3. Sur Desktop, appuyez sur **Scanner le code du téléphone** et présentez le téléphone à la caméra de votre ordinateur. Desktop affiche **✓ Appairé**.

Si une caméra ne fonctionne pas, appairez avec un code. Sur Desktop, choisissez **Appairer avec un code** : un code de 8 caractères apparaît, valable trois minutes et une seule fois. Sur le téléphone, choisissez **Appairer avec un code** et saisissez-le. Les deux écrans affichent alors le même nombre à 4 chiffres : vérifiez qu'ils correspondent et appuyez sur **Appairer** sur Desktop. Si le nombre affiché sur Desktop n'est pas celui de votre téléphone, appuyez sur **Refuser**. Sous Windows, autorisez Specrails sur les réseaux privés si le pare-feu le demande.

Vous pouvez appairer un même téléphone avec plusieurs Desktop, par exemple le Mac du bureau et celui de la maison. Dans l'app, **Paramètres ▸ Desktops appairés** les liste : touchez l'un d'eux pour y passer.

## Se repérer dans l'app

- **Le menu.** Touchez le bouton rond en haut à gauche, ou balayez vers la droite sur le premier écran. Il contient **Votre décision est attendue**, vos **Projets**, vos missions **Récentes** et **Tout voir**. En bas se trouvent **Paramètres**, **Rechercher** et **Nouvelle mission**.
- **Rechercher.** **Rechercher**, dans le menu, trouve les missions (titres et messages), les Specs, les fichiers et les projets, regroupés par type.
- **Précédent et suivant.** Balayez vers la droite pour revenir en arrière et vers la gauche pour avancer, comme dans un navigateur. Pendant le geste, l'écran de destination apparaît en dessous.
- **Accueil.** **Sur quoi travaillons-nous ?** Choisissez en dessous un projet et un modèle, décrivez la mission et envoyez-la. Au-dessus, la carte **Votre décision est attendue** liste ce qui vous attend.

## Ce que vous pouvez faire depuis le téléphone

### Missions

Dans une mission, vous pouvez :

- voir la réponse pendant que l'agent l'écrit, et ce qu'il fait pendant ce temps : au-dessus de la zone de message, le premier bouton est la Spec de la mission (où elle en est et ce qu'il reste), et d'autres ouvrent son plan et ses agents ;
- envoyer un message pendant qu'il travaille : il attend sous **En file pour le prochain tour**, où vous pouvez le modifier, **Orienter maintenant** ou le retirer. Sans connexion, il part tout seul dès qu'elle revient ;
- joindre une photo ou un fichier avec **+** ;
- voir les apps lancées par l'agent, avec l'adresse pour les ouvrir sur votre réseau.

Sous chaque réponse de l'agent, vous avez **Copier** et **Dériver d'ici**. Une dérivation est une nouvelle mission avec la conversation jusqu'à ce point. Le menu **…** de la mission propose **Dériver dans une nouvelle mission**, **Renommer**, **Ajouter aux favorites**, **Archiver** et **Mettre à la corbeille** (avec **Annuler**). Les favorites sont les mêmes que sur Desktop.

### Une Spec

L'écran de la Spec s'ouvre depuis son bouton dans le chat, depuis le tableau ou depuis les rails. Il fait ce que fait le panneau Spec sur Desktop :

- **Tant que c'est un Intent** : le lire, répondre à ce qu'il vous revient de décider, changer ce que vous voulez et dire oui une seule fois : **Construire maintenant**, **Le laisser se construire seul** ou **Enregistrer seulement**. Un texte qui contient un chemin de votre ordinateur ne peut pas être modifié sur le téléphone : changez-le sur Desktop.
- **Enregistrée** : la construire maintenant, ou la laisser se construire seule avec sa limite.
- **En construction** : chaque critère avec sa preuve, ce qu'il reste avant la livraison, la dernière vérification, la revue, les décisions, les règles et ce qu'a fait le superviseur. Chaque chose qui vous attend est une carte avec sa décision.
- **Livrée** : si GitHub accepte maintenant sa pull request, dans une ligne fixée en bas de l'écran pendant que la Spec défile, avec **Fusionner** ; quand son agent peut corriger ce qui bloque, **Résoudre les conflits**, **Corriger les vérifications** ou **Mettre à jour**. Voir [la fusion](../building/3-verification-review-and-delivery.md#merging).

Les règles de **La machine** et de **Ce que seule une personne possède** s'affichent sur le téléphone mais se modifient sur Desktop.

### Tableau, rails et chaînes

La barre du bas d'une mission bascule entre le chat, **Tableau** et **Statistiques**. Sur **Tableau**, chaque carte montre l'état de sa Spec. **Rails** liste les Specs que l'agent construit seul, avec le temps et la dépense face à leur limite, et ce qu'attendent celles qui sont en pause. Les chaînes s'affichent au-dessus : lancez-en une en choisissant qui construit ses Specs et une limite pour toutes, **Mettre en pause**, **Relancer** et, une fois terminée, **Fusionner**. Ordonner, renommer et dissoudre une chaîne se fait sur Desktop.

### Votre décision est attendue

**Votre décision est attendue** regroupe par projet tout ce qui vous attend, comme la liste [À traiter](../getting-started/7-the-inbox.md) dans Desktop. Vous pouvez reporter une ligne ou la marquer comme faite ; Desktop voit la même chose. Quand les Specs de vos rails attendent que vous vous connectiez, la ligne indique à quel service et sur quel ordinateur. Vous le faites là-bas, et elles continuent d'elles-mêmes.

### Options du projet

Le menu **…** d'un projet ouvre ses paramètres, **Code** (les fichiers du projet) et **Corbeille**. **Corbeille** garde les missions et les Specs supprimées ; **Restaurer** en récupère une. La suppression définitive se fait sur Desktop.

**Statistiques** montre la dépense d'IA, sa tendance et les tokens, sur 7, 30 ou 90 jours et par fournisseur.

### Tablettes

Sur un grand écran, les missions affichent la liste à côté de la conversation, et deux missions côte à côte. Au clavier, **⌘↵** envoie, **Esc** revient en arrière et **⌘1–3** change de section.

### Clair ou sombre

**Paramètres ▸ Apparence ▸ Thème** dans l'app propose **Auto**, **Clair** et **Sombre**.

## Permissions

Le téléphone suit les mêmes règles que le [serveur MCP](5-mcp-server.md) de Desktop. **Paramètres ▸ MCP** sur Desktop décide de ce qu'il peut faire : faire des modifications, dépenser de l'argent en travail d'IA, ou faire des actions irréversibles. Une action désactivée le signale sur le téléphone.

Quand vous lancez une Spec sur un rail, ou une chaîne, vous voyez d'abord sa limite de temps et d'argent. Écrire à un agent coûte aussi, sans confirmation. Une action irréversible montre exactement ce qu'elle fera et attend votre **Oui**.

Dans **Paramètres ▸ Mobile** sur Desktop, vous pouvez limiter un appareil appairé à certains projets. Cet appareil garde les Specs, les rails et ce qui vous attend pour ces projets. Les missions ont besoin d'accéder à tous les projets.

## Loin de votre Wi-Fi

Un téléphone appairé parle directement à votre ordinateur, par une connexion chiffrée. Ainsi, vos missions, vos Specs et votre code ne passent jamais par un de nos serveurs.

Seuls l'appairage avec un code et la reconnexion en utilisent un : le téléphone et Desktop se retrouvent grâce à une petite boîte aux lettres sur specrails.dev. Elle transporte les informations de connexion (adresses réseau et identifiants d'appareil), qui expirent au bout de 60 secondes, et rien sur vos projets.

Sur le même Wi-Fi, ça marche tout seul. Hors de chez vous, mettez les deux appareils sur le même réseau privé, par exemple avec **Tailscale** : installez-le sur l'ordinateur et sur le téléphone, et connectez-vous au même compte.

Sans réseau privé, le téléphone peut quand même lire vos projets et demander des choses à vos ordinateurs [par le cloud](../cloud/4-phone-and-notices.md).

## En cas de problème

- **L'appairage ou la reconnexion échoue.** Vérifiez que les deux appareils sont sur le même Wi-Fi ou le même réseau privé, et que le réseau n'isole pas les appareils entre eux. Vérifiez que Desktop est ouvert et que **Paramètres ▸ Mobile** indique l'accès activé. Puis rouvrez l'écran d'appairage pour obtenir un nouveau QR code.
- **L'app affiche Mettez à jour Specrails Desktop.** Mettez Desktop à jour sur votre ordinateur, puis vérifiez à nouveau.
- **Une action se dit désactivée.** Activez-la dans **Paramètres ▸ MCP** sur Desktop.
- **Un projet manque.** L'appareil est peut-être limité à certains projets dans **Paramètres ▸ Mobile** sur Desktop.

## À garder à l'esprit

- **Des notifications tant que l'app est ouverte.** Le téléphone vous prévient, dans n'importe quel projet, quand un rail livre, s'arrête (avec la règle qui l'a arrêté) ou demande à amender un critère, et quand quelque chose vous attend. Une fois l'app fermée, l'appairage à lui seul n'en apporte aucune.
- **Les notifications quand l'app est fermée** arrivent [par le cloud](../cloud/4-phone-and-notices.md#notices), si vous vous connectez sur le téléphone et les activez.
- **Gardez Desktop ouvert.** Un téléphone appairé parle à un Desktop en marche. Si votre ordinateur se met en veille ou si Desktop se ferme, les mises à jour en direct s'interrompent jusqu'à son retour. [Garder l'ordinateur éveillé](../insights/4-background-processes.md) l'évite.
- **Rien ne s'exécute sur le téléphone.** Les dépôts, les sessions des fournisseurs et le travail des agents restent sur votre ordinateur.
