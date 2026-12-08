# Le compagnon mobile {#mobile-companion}

Specrails Companion est l'app pour téléphone et tablette de votre Specrails Desktop. Vous y décidez des livraisons, répondez à ce qui vous attend, suivez et orientez des missions pendant que l'agent écrit, récupérez des exécutions et lancez le travail suivant. C'est une télécommande pour votre propre Desktop : le travail tourne toujours sur votre ordinateur.

## Avant de commencer

- **Utilisez le dernier Specrails Desktop.** L'app a besoin d'un Desktop récent. Avec une version plus ancienne, elle affiche **Mettez à jour Specrails Desktop** : mettez Desktop à jour (**Paramètres ▸ Mises à jour**), puis vérifiez à nouveau.
- **Ouvrez l'app.** Sur votre téléphone, allez sur specrails.dev/companion-app et ajoutez-la à votre écran d'accueil.
- **Vous voulez seulement regarder ?** Ouvrez la démo. Elle contient des données d'exemple et tous les écrans, mais ses actions répondent seulement que la démo sert à regarder.

## Appairer votre téléphone

L'appairage se fait avec deux QR codes, sans rien taper :

1. Sur Desktop, ouvrez **Paramètres ▸ Mobile**, activez l'accès et choisissez **Appairer le compagnon web**. Un QR code s'affiche.
2. Dans l'app, choisissez **Connecter à Desktop** et scannez-le.
3. Le téléphone affiche un second QR code. Présentez-le à la caméra du Mac ; Desktop confirme l'appairage.

Vous pouvez appairer un même téléphone avec plusieurs Desktop, par exemple le Mac du bureau et celui de la maison. Dans l'app, **Paramètres ▸ Desktops appairés** les liste, et le titre de l'accueil passe de l'un à l'autre.

## Se repérer dans l'app

- **Le menu.** Touchez le bouton rond en haut à gauche, ou balayez vers la droite sur le premier écran. Il contient **Votre décision est attendue**, vos **Projets**, vos missions **Récentes** et **Tout voir**. En bas se trouvent **Paramètres**, **Rechercher** et **Nouvelle mission**.
- **Rechercher.** **Rechercher**, dans le menu, trouve les missions (titres et messages), les specs, les exécutions, les fichiers et les projets, regroupés par type.
- **Précédent et suivant.** Balayez vers la droite pour revenir en arrière et vers la gauche pour avancer, comme dans un navigateur. Pendant le geste, l'écran de destination apparaît en dessous.
- **Accueil.** **Sur quoi travaillons-nous ?** Choisissez en dessous un projet et un modèle, décrivez la mission et envoyez-la. Au-dessus, la carte **Votre décision est attendue** liste les décisions en attente : questions des agents et revues prêtes.

## Ce que vous pouvez faire depuis le téléphone

### Accueil

**Après un redémarrage de Desktop.** Si Desktop a redémarré pendant que du travail tournait, une carte indique ce qui a été interrompu. **Reprendre les missions** affiche d'abord le coût ; **Fermer** les laisse en l'état. Une exécution interrompue s'ouvre sur son propre écran.

### Missions

Dans une mission, vous pouvez :

- voir la réponse pendant que l'agent l'écrit ;
- envoyer un message pendant qu'il travaille : il attend sous **En file pour le prochain tour**, où vous pouvez le modifier, **Orienter maintenant** ou le retirer ;
- joindre une photo ou un fichier avec **+** ;
- décider de ses cartes : créer la spec, l'assigner, la construire dans Intent ou sur un rail, ou corriger la CI de la PR ;
- voir les apps lancées par l'agent, avec l'adresse pour les ouvrir sur votre réseau ;
- continuer après une limite d'usage, ou mettre en pause ou passer la main à son Intent.

Sous chaque réponse de l'agent, vous avez **Copier** et **Dériver d'ici**. Une dérivation est une nouvelle mission avec la conversation jusqu'à ce point. Elle s'ouvre aussitôt, et une ligne **Créée à partir de**, là où s'arrête l'historique copié, renvoie à l'originale. Le menu **…** de la mission propose **Dériver dans une nouvelle mission**, **Renommer**, **Ajouter aux favorites**, **Archiver** et **Mettre à la corbeille** (avec **Annuler**). Les favorites sont les mêmes que sur Desktop.

### Tableau et rails

La barre du bas d'une mission bascule entre le chat, **Tableau** et **Statistiques**. **Tableau** a deux onglets, **Specs** et **Rails**.

- **Specs.** Créez des specs (rapide, exploration ou rédigée), modifiez-les, joignez une photo, déplacez-les vers un rail ou supprimez-les. Une spec affiche son texte complet et ses critères d'acceptation.
- **Notes pour le prochain lancement.** Sur une spec, **Ajouter une note** indique à l'agent quoi changer la prochaine fois que cette spec s'exécute. Vous pouvez mettre une note de côté et la **Réutiliser** plus tard.
- **Rails.** Chaque rail affiche sa boucle, son moteur et ses specs, avec **Lancer** et Annuler. Quand deux rails ou plus sont prêts, **Lancer les N rails** les démarre ensemble. La prévision de coût de Desktop s'affiche d'abord.

### Exécutions

Une exécution s'ouvre sur son résultat : où elle s'est arrêtée et pourquoi. En dessous figurent les façons de la récupérer que propose Desktop ; la recommandée vient en premier, avec ce qu'elle fera. Par exemple :

- **Continuer** reprend à l'étape qui a échoué avec la même spec.
- **Continuer avec une consigne** fait de même, avec vos mots pour l'agent.
- **Continuer vers la revue** envoie le travail en revue tout de suite.
- **Recommencer** la relance depuis le début.
- Si le fournisseur a atteint sa limite d'usage, vous pouvez continuer avec un autre fournisseur.

Pendant qu'une exécution tourne, **Dire à l'agent** lui envoie une note. Il la lit à son prochain tour, sans arrêter l'exécution. Vous pouvez aussi la mettre en pause et la reprendre. En dessous : le coût, la durée, le modèle et les étapes, avec un **Résumé** et le **Journal** complet.

### Ce qui vous attend et les livraisons

- **Votre décision est attendue** regroupe par projet tout ce qui vous attend. Depuis une ligne, vous pouvez répondre à une question, voir les changements, créer une pull request brouillon, approuver ou rejeter. Vous pouvez reporter une ligne ou la marquer comme faite ; Desktop voit la même chose. **Voir les options** liste tout ce que Desktop propose pour cette ligne.
- **La revue d'une livraison** montre ce qui a changé, comment cela a été vérifié, quoi regarder, l'aperçu du merge, la CI et le diff de chaque fichier modifié. Ensuite, vous créez la pull request, fusionnez, demandez des changements avec une note, corrigez la CI ou abandonnez.

### Options du projet

Le menu **…** d'un projet ouvre **Livraisons**, **Exécutions** (son historique), ses paramètres, **Code** (les fichiers du projet) et **Corbeille**. **Corbeille** garde les missions et specs supprimées ; **Restaurer** en récupère une. La suppression définitive se fait sur Desktop. Le même menu permet de mettre en pause ou de reprendre la file du projet.

**Statistiques** montre la dépense IA et sa tendance, les exécutions, les tokens, la moyenne par exécution et le taux d'échec, sur 7, 30 ou 90 jours et par fournisseur.

### Tablettes

Sur un grand écran, les missions affichent la liste à côté de la conversation, et deux missions côte à côte. Les livraisons affichent les fichiers à côté du diff ouvert. Au clavier, **⌘↵** envoie, **Esc** revient en arrière et **⌘1–3** change de section.

## Permissions

Le téléphone suit les mêmes règles que le serveur MCP de Desktop. **Paramètres ▸ MCP** sur Desktop décide de ce qu'il peut faire : modifier, dépenser de l'argent en exécutions IA ou faire des actions irréversibles. Une action désactivée le signale sur le téléphone.

Une action qui coûte de l'argent affiche d'abord son coût. Une action irréversible montre exactement ce qu'elle fera et attend votre **Oui**.

Dans **Paramètres ▸ Mobile** sur Desktop, vous pouvez limiter un appareil appairé à certains projets. Cet appareil garde les specs, les rails, les exécutions, ce qui vous attend et les livraisons de ces projets. Les missions ont besoin d'accéder à tous les projets.

## Loin de votre Wi-Fi

Le téléphone parle directement à votre Mac, par une connexion chiffrée ; rien ne passe par un service cloud. Sur le même Wi-Fi, ça marche tout seul.

Hors de chez vous, mettez les deux appareils sur le même réseau privé, par exemple avec **Tailscale** : installez-le sur le Mac et sur le téléphone, et connectez-vous au même compte. L'app atteint alors votre Mac comme si vous étiez chez vous.

## En cas de problème

- **L'appairage ou la reconnexion échoue.** Vérifiez que les deux appareils sont sur le même Wi-Fi ou le même réseau privé, et que le réseau n'isole pas les appareils entre eux. Vérifiez que Desktop est ouvert et que **Paramètres ▸ Mobile** indique l'accès activé. Puis rouvrez l'écran d'appairage pour obtenir un nouveau QR code.
- **L'app affiche Mettez à jour Specrails Desktop.** Mettez Desktop à jour sur votre ordinateur, puis vérifiez à nouveau.
- **Une action se dit désactivée.** Activez-la dans **Paramètres ▸ MCP** sur Desktop.
- **Un projet manque.** L'appareil est peut-être limité à certains projets dans **Paramètres ▸ Mobile** sur Desktop.

## À garder à l'esprit

- **Notifications locales uniquement.** Quand l'app est ouverte, le téléphone vous prévient quand un rail ou une boucle se termine et quand quelque chose vous attend. Fermée, elle ne reçoit rien.
- **Gardez Desktop ouvert.** L'app parle à un Desktop en marche. Si votre Mac se met en veille ou si Desktop se ferme, les mises à jour en direct s'interrompent jusqu'à son retour.
- **Rien ne s'exécute sur le téléphone.** Les dépôts, les sessions des fournisseurs et les exécutions restent sur votre ordinateur.
