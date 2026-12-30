# Profils dans le cloud {#cloud-profiles}

Un profil dans le cloud garde à jour, sur tous vos ordinateurs, les projets que vous choisissez, et vous permet de les suivre depuis votre téléphone. Il est facultatif : sans lui, Specrails ne demande aucun compte et vos projets restent sur cet ordinateur.

## Choisir les projets que vous voyez

Le menu à gauche de la barre de titre les présente par profil :

- **Local** : les projets qui sont seulement sur cet ordinateur.
- **Vos profils dans le cloud**, par leur nom. Chacun réunit des projets qui vont ensemble, comme ceux du travail, de la maison ou d'un client.
- **Tous** : tous les projets à la fois.

Sous chaque profil, vous voyez où il en est : **À jour**, **Mise à jour**, **Pas de connexion** ou **Demande votre attention**.

## Ce qui va dans le cloud et ce qui n'y va pas {#what-travels}

Specrails Cloud garde une copie de ce que contiennent vos profils. Elle est chiffrée sur votre ordinateur avant d'en sortir, et seuls les ordinateurs et téléphones que vous laissez entrer peuvent la lire. Le serveur ne le peut pas.

Ce qui y va, pour chaque projet que vous mettez dans un profil :

- Son nom et l'adresse de ses dépôts, pour qu'un autre ordinateur puisse l'ouvrir.
- Ses Specs et ses chaînes, avec leur historique et l'avancement de chaque construction.
- Ses missions, avec tout ce qui s'y est dit, leur durée et leur dépense.
- Ses paramètres, ses règles et ses instructions. Tout part tel que c'est écrit, y compris les commandes de vérification et les messages : n'y mettez aucun secret.
- Ce que chaque ordinateur y dépense, additionné par jour.

Vos préférences de l'app y vont aussi, comme le thème, la langue et les limites de dépense.

Ce qui n'y va pas :

- **Votre code.** Il vit dans votre dépôt et passe d'un ordinateur à l'autre avec Git, comme toujours. Ce qu'une mission en cite part avec ses messages.
- **Vos clés et vos connexions** à Claude, Codex et aux autres fournisseurs, et les valeurs des variables d'environnement. Seuls les noms des variables y vont.
- **Les fichiers joints.** De ceux d'une mission, les autres ordinateurs voient les noms ; de ceux d'une Spec, rien. Le téléphone peut demander les images d'une mission : l'ordinateur qui les a les lui envoie chiffrées, et elles sont effacées du cloud à leur arrivée, ou au plus tard dans l'heure.
- **Ce qu'affichent vos vérifications et vos preuves.** Les autres ordinateurs voient si elles sont passées.
- **Les projets de Local** et les missions sans projet.

## Commencer

1. Ouvrez **Paramètres ▸ Profils** et choisissez **Se connecter avec GitHub**. Votre navigateur s'ouvre pour terminer. GitHub dit seulement à Specrails qui vous êtes : il ne lui donne aucun accès à vos dépôts.
2. Choisissez **Nouveau profil…** et donnez-lui un nom.
3. Dans le nouveau profil, choisissez **Déplacer un projet ici…**. La fenêtre indique ce qui part et ce qui reste. **Déplacer vers le profil** l'y place.
4. Créez votre code de récupération, comme l'explique la section suivante.

Specrails Cloud n'est pas encore ouvert à tous : pour l'instant, seuls les comptes GitHub invités peuvent se connecter. Si le vôtre ne l'est pas, Specrails vous le dit et continue de fonctionner sur cet ordinateur comme avant.

## Garder un code de récupération {#recovery-code}

Dans **Paramètres ▸ Profils**, sous **Code de récupération**, choisissez **Créer un code**. Gardez-le là où vous gardez vos mots de passe, puis choisissez **Je l’ai gardé en lieu sûr** : ensuite, il n'est plus affiché.

Le code ouvre vos profils sur un nouvel ordinateur si vous perdez tous les autres. Sans lui, et s'il ne vous reste aucun de vos ordinateurs, personne ne peut les y ouvrir, pas même nous.

## Ajouter un autre ordinateur {#second-computer}

1. Sur le nouvel ordinateur, ouvrez **Paramètres ▸ Profils** et connectez-vous avec le même compte GitHub. Il affiche des lettres.
2. Sur un ordinateur qui est déjà entré, ouvrez **Paramètres ▸ Profils**. Sous **Un ordinateur veut entrer**, il y a aussi des lettres.
3. Comparez-les. Si ce sont les mêmes, choisissez **Ce sont les mêmes** sur le nouvel ordinateur, puis **Ce sont les mêmes : le laisser entrer** sur l'autre. Sinon, n'allez pas plus loin : quelqu'un pourrait s'être interposé.

Si vous n'avez plus d'autre ordinateur, choisissez **Utiliser le code de récupération** sur le nouveau et saisissez votre code.

Le nouvel ordinateur a maintenant vos profils : il peut tous les lire, et les modifier. La page suivante explique comment [y ouvrir leurs projets](2-several-computers.md).

## À garder à l'esprit

- **Rien n'est construit dans le cloud.** Vos agents continuent de travailler sur vos ordinateurs, avec vos propres fournisseurs. Un ordinateur éteint, en veille ou avec Specrails fermé ne construit rien.
- **Vos dossiers restent où ils sont.** Déplacer un projet vers un profil ne déplace aucun fichier de votre code.
- **Un profil n'est qu'à vous.** Il relie vos propres ordinateurs et téléphones. Il ne partage pas un projet avec d'autres personnes : cela se fait toujours avec Git.
- **La place est limitée** : 20 profils, 20 ordinateurs et 5 téléphones, avec 50 Mo par profil et 100 Mo en tout. Si les missions d'un projet ne tiennent pas toutes, celles où rien n'a été dit depuis le plus longtemps restent sur leur ordinateur, et Specrails vous le dit.
