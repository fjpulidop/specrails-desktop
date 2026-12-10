# Discuter avec l'agent

Discuter avec l'agent est la principale façon de travailler avec Specrails. Chaque conversation est une **mission** : vous dites ce que vous voulez, et l'agent lit votre projet, écrit des specs, lance le travail et vous apporte les décisions.

## Où se trouve le chat

- **Dans Mission** (là où vous commencez), la mission est le chat. Il occupe toute la fenêtre, et la barre latérale gauche liste vos projets et vos missions.
- **Dans le Tableau**, l'agent attend dans une bulle flottante. Cliquez dessus, ou appuyez sur **Cmd+Shift+A** (**Ctrl+Shift+A** sous Windows et Linux), pour discuter tout en regardant le tableau.

## Demander quelque chose

Décrivez le résultat voulu et les limites. Tapez `@` pour ajouter un fichier, un rail ou un autre contexte, et `#` pour ajouter une spec. Les numéros de spec et les identifiants d'exécution dans les réponses sont des liens.

Pour construire un changement avec l'agent, partez du problème : voir [Intent](../missions/6-intent-mode.md).

Si l'agent est occupé, votre message attend son tour. Vous pouvez le modifier, le supprimer ou utiliser **Orienter** pour le lui remettre sans l'arrêter. Voir [l'orientation](../missions/2-steering-and-receipts.md).

## Choisir ce que l'agent peut faire

Le niveau à côté de la zone de message fixe la limite. Appuyez sur **Shift+Tab** pour le changer. Chaque niveau inclut les précédents :

| Niveau | Ce qu'il peut faire |
| --- | --- |
| **Observer** | Lire seulement ; rien ne change |
| **Modifier** | Créer et modifier des specs et des paramètres |
| **Opérer** | Lancer un travail d'IA qui coûte de l'argent |
| **Autonome** | Supprimer et arrêter des choses |

Les missions démarrent en **Autonome** tant que vous n'avez pas choisi un autre niveau ; ensuite, Specrails retient votre choix. Passer à **Autonome** demande une confirmation. Si une action exige un niveau supérieur, l'agent s'arrête et vous dit lequel.

## Suivre le travail

**Plan** affiche la liste de tâches de l'agent au fil de son avancement. Quand il lance une exécution, une bande au-dessus de la zone de message montre ce que fait l'exécution, le temps écoulé et le coût jusqu'ici, et propose ce dont elle a besoin de vous. Cliquez sur la bande pour voir toute l'exécution.

## Voir à quel point le contexte est plein

Le petit anneau à côté de la zone de message montre quelle part de la mission l'IA a encore sous les yeux. Cliquez dessus pour les chiffres. Quand il est presque plein, **Repartir de zéro avec un résumé** ouvre une nouvelle session qui ne connaît qu'un résumé de la mission. Votre historique reste.

## Travailler sur plusieurs missions côte à côte

- **En ouvrir une à côté d'une autre.** Faites glisser une mission de la barre latérale sur celle où vous êtes. Ou faites un clic droit dessus et choisissez **Vue partagée**, **Ouvrir à droite** ou **Ouvrir en dessous**.
- **En démarrer une nouvelle à côté.** Utilisez la flèche à côté de **Nouvelle mission** : **Ouvrir à droite**, **Ouvrir en dessous** ou **Ouvrir dans une nouvelle fenêtre**.
- **Les organiser.** **Diviser et organiser les panneaux**, en haut de chaque mission, déplace, échange, agrandit ou ferme un panneau. Faites glisser la ligne entre deux panneaux pour les redimensionner. Fermer un panneau n'arrête jamais la mission.

## Garder vos missions en ordre

- **Renommer :** double-cliquez sur le nom dans la barre latérale.
- **Filtrer :** l'icône à côté de **Projets** affiche les missions **Toutes**, **Actives** (au travail en ce moment) ou **Archivées**.
- **Favorites :** **Ajouter aux favorites** garde une mission en haut. Votre téléphone affiche [les mêmes favorites](4-mobile-companion.md).
- **Archiver** garde une mission terminée en lecture seule jusqu'à ce que vous la **Restaurer**. Les missions supprimées restent dans **Supprimés récemment** pendant 30 jours.

Sélectionnez du texte dans une mission pour le réutiliser : **Poser une question** (une question à part, non enregistrée), **Ajouter à la mission** ou **Démarrer une autre mission**.

## Sous-agents

Certains fournisseurs répartissent une tâche entre des sous-agents qui travaillent en parallèle. Ils sont activés par défaut, et chacun s'ajoute au coût. Désactivez-les dans **Paramètres du projet ▸ Sous-agents**, ou choisissez-y, sous **Exécuter les sous-agents avec**, un autre fournisseur et un autre modèle pour eux.

## Connecteurs

Les missions peuvent utiliser les connecteurs et les serveurs MCP que vous avez configurés dans Claude ou Codex. Ils sont activés au départ, et certains ajoutent des milliers de tokens à chaque requête. **Paramètres ▸ Fournisseurs d'IA ▸ Connecteurs dans les missions** les liste : désactivez ceux dont vous n'avez pas besoin. **Mesurer les tailles** estime ce que chacun ajoute.
