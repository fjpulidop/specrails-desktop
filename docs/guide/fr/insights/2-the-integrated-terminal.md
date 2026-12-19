# Utiliser le terminal du projet {#integrated-terminal}

Le terminal intégré vous donne votre propre shell à côté de vos missions et de votre tableau.

## L'ouvrir

Appuyez sur **Cmd+J** (**Ctrl+J** sous Windows et Linux) ou utilisez le bouton à l'extrémité droite de la barre d'état. Vous pouvez garder jusqu'à dix sessions par projet, chacune dans son propre onglet que vous pouvez renommer. Elles démarrent dans le dossier du projet avec votre profil de shell, et continuent de tourner quand vous masquez le panneau, changez d'onglet ou changez de projet ; seule la fermeture d'une session y met fin. L'état du panneau est mémorisé par projet, et **Cmd+F** cherche dans l'historique défilant.

## Confirmer le répertoire

Vérifiez le projet, le dépôt et le répertoire courant sélectionnés avant de lancer une commande. Dans un projet à plusieurs dépôts, des chemins relatifs semblables peuvent désigner du code différent. Un onglet de terminal ne suit pas le checkout d'une Spec : pour regarder ce qu'un agent construit, faites `cd` dans ce checkout.

Utilisez les commandes de développement et de vérification documentées du projet. Gardez visibles les services qui tournent longtemps, et arrêtez le processus que vous avez lancé quand il n'est plus utile.

## Observer les services lancés par les agents

Pour un serveur lancé par un agent, ouvrez [Processus](4-background-processes.md). Cette vue garde des journaux limités et l'identité du processus même après la disparition de la pastille en direct.

La sortie du terminal et les journaux des processus peuvent contenir des données de l'application ou des secrets. Relisez-les avant de les copier ou de les joindre à un autre service.
