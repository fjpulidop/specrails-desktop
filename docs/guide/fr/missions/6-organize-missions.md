# Travailler avec plusieurs missions

Parler à l'agent est la principale façon de travailler avec Specrails. Cette page explique où se trouve le chat, comment garder plusieurs missions côte à côte et ce qu'une mission consomme.

## Où est le chat

- **Dans Mission** (là où vous commencez), la mission est le chat. Elle remplit la fenêtre, et la barre latérale gauche liste vos projets et vos missions.
- **Dans le Tableau**, l'agent attend dans une bulle flottante. Cliquez dessus, ou appuyez sur **Cmd+Shift+A** (**Ctrl+Shift+A** sous Windows et Linux), pour lui parler pendant que vous regardez le tableau.
- **Sur un autre de vos ordinateurs**, pour un projet d'un profil dans le cloud, vous pouvez lire les missions qui sont sur celui-ci et [les continuer là-bas](../cloud/2-several-computers.md#continue-here). Un seul ordinateur à la fois écrit dans une mission.

## Voir ce qu'une mission consomme

**Consommation**, à côté de la zone de message, montre les tokens et le coût de la mission, par agent : l'agent principal et ses sous-agents. Elle vous prévient quand la conversation remplit la plus grande partie de la fenêtre de contexte de l'agent. Quand elle est presque pleine, `/compact` (ou **Repartir de zéro avec un résumé**) démarre une nouvelle session qui ne connaît qu'un résumé de la mission. Votre historique reste.

## Travailler dans plusieurs missions côte à côte

- **Ouvrir l'une à côté de l'autre.** Faites glisser une mission depuis la barre latérale sur celle où vous êtes. Ou faites un clic droit dessus et choisissez **Vue partagée**, **Ouvrir à droite** ou **Ouvrir en dessous**.
- **En démarrer une nouvelle à côté.** Utilisez la flèche à côté de **Nouvelle mission** : **Ouvrir à droite**, **Ouvrir en dessous** ou **Ouvrir dans une nouvelle fenêtre**.
- **Les organiser.** **Diviser et organiser les panneaux**, en haut de chaque mission, déplace, échange, agrandit ou ferme un panneau. Faites glisser la ligne entre deux panneaux pour les redimensionner. Fermer un panneau n'arrête jamais la mission.

## Garder vos missions en ordre

- **Renommer :** double-cliquez sur le nom dans la barre latérale.
- **Filtrer :** l'icône à côté de **Projets** affiche **Toutes**, **Actives** (qui travaillent en ce moment) ou **Archivées**.
- **Favorites :** **Ajouter aux favorites** garde une mission en haut. Votre téléphone affiche [les mêmes favorites](../integrations/4-mobile-companion.md).
- **Archiver** garde une mission terminée en lecture seule jusqu'à ce que vous choisissiez **Restaurer**. Les missions supprimées d'un projet restent 30 jours dans **Supprimés récemment**, dans le projet.

Sélectionnez du texte dans une mission pour le réutiliser : **Poser une question** (une question à part, qui n'est pas enregistrée), **Ajouter à la mission** ou **Démarrer une autre mission**.

## Sous-agents {#sub-agents}

Certains fournisseurs répartissent une tâche entre des sous-agents qui travaillent en parallèle. Ils sont activés par défaut, et chacun s'ajoute au coût. Désactivez-les dans **Paramètres du projet ▸ Sous-agents**, ou choisissez-y, sous **Exécuter les sous-agents avec**, un autre fournisseur et un autre modèle pour eux.

## Connecteurs

Les missions peuvent utiliser les connecteurs et les serveurs MCP que vous avez configurés dans Claude ou Codex. Ils démarrent activés, et certains ajoutent des milliers de tokens à chaque requête. **Paramètres ▸ Fournisseurs d'IA ▸ Connecteurs dans les missions** les liste : désactivez ceux dont vous n'avez pas besoin. **Mesurer les tailles** estime ce que chacun ajoute.
