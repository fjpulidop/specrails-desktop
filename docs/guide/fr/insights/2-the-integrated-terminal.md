# Utiliser le terminal du projet {#integrated-terminal}

Le terminal intégré vous donne votre propre shell à côté de vos missions et de votre tableau.

## L'ouvrir

En dehors d'une mission, appuyez sur **Cmd+J** (**Ctrl+J** sous Windows et Linux) ou utilisez le bouton à l'extrémité droite de la barre d'état. Vous pouvez garder jusqu'à dix sessions par projet, chacune dans son propre onglet que vous pouvez renommer. Ces sessions démarrent dans le dossier du projet avec votre profil de shell, et continuent de tourner quand vous masquez le panneau, changez d'onglet ou changez de projet ; seule la fermeture d'une session y met fin. L'état du panneau est mémorisé par projet, et **Cmd+F** cherche dans l'historique défilant.

Dans une mission, le terminal est un onglet de la mission et non un panneau en bas, et la barre d'état n'a pas son bouton. Utilisez le bouton du terminal dans la barre de titre de la mission, ou **Cmd+J** (**Ctrl+J**) pour passer du terminal à la conversation. **+** en ouvre un autre, un double-clic sur un onglet le renomme et sa fermeture met fin à la session. Tant que la mission construit une Spec, les nouveaux terminaux démarrent dans la copie de cette Spec ; sinon, dans le dossier du projet. Les onglets d'une mission ne sont pas restaurés après avoir quitté l'application. Le bouton **▶** d'une commande dans une réponse l'exécute sur place et affiche sa sortie dans un cadre en dessous, d'où vous pouvez l'arrêter ou l'ouvrir dans un onglet de terminal.

Les commandes d'une mission s'exécutent dans un même terminal, celui qu'ouvre **Cmd+J** : la variable ou le dossier que l'une définit est là pour la suivante, et pour ce que vous tapez vous-même. Tant que l'une d'elles continue, comme un serveur, la suivante s'exécute dans un autre terminal, qui démarre dans le même dossier avec les mêmes variables d'environnement. Arrêter une commande lui demande de se terminer, comme **Ctrl+C** ; appuyez de nouveau pour forcer l'arrêt. Le terminal reste dans les deux cas. Si vous le fermez, la commande suivante démarre dans un terminal vierge.

## Confirmer le répertoire

Vérifiez le projet, le dépôt et le répertoire courant sélectionnés avant de lancer une commande. Dans un projet à plusieurs dépôts, des chemins relatifs semblables peuvent désigner du code différent. Un terminal ouvert en dehors d'une mission ne suit pas la copie d'une Spec : pour regarder ce qu'un agent construit, faites `cd` dans cette copie.

Utilisez les commandes de développement et de vérification documentées du projet. Gardez visibles les services qui tournent longtemps, et arrêtez le processus que vous avez lancé quand il n'est plus utile.

## Observer les services lancés par les agents

Pour un serveur lancé par un agent, ouvrez [Processus](4-background-processes.md). Cette vue garde des journaux limités et l'identité du processus même après la disparition de la pastille en direct.

La sortie du terminal et les journaux des processus peuvent contenir des données de l'application ou des secrets. Relisez-les avant de les copier ou de les joindre à un autre service.
