# Ajouter un projet et ses dépôts

Un projet est un produit avec un seul ensemble partagé de Specs. Il peut contenir un dépôt, plusieurs dépôts, ou des dossiers supplémentaires utilisés uniquement comme contexte.

## Choisir comment commencer

Choisissez **Ajouter un projet** dans la barre latérale. Specrails vous demande comment vous voulez commencer :

| Choix | Utilisez-le quand |
| --- | --- |
| **Projet existant** | Le code est déjà sur votre ordinateur ou sur GitHub |
| **Nouveau projet** | Vous n'avez qu'une idée |
| **En parler dans une mission** | Vous ne savez pas de quels dépôts vous avez besoin. Dites votre objectif à l'agent : il trouve les dépôts qui conviennent, ou en crée un, et configure le projet avec vous |

Un projet qui est déjà dans un profil dans le cloud ne s'ajoute pas une seconde fois : [ouvrez-le depuis son profil](../cloud/2-several-computers.md#open-projects), et ses Specs et ses missions viennent avec lui.

## Ajouter un projet existant

1. Dans **Chemin du projet**, choisissez le dossier qui contient votre code. Pour le récupérer depuis GitHub, choisissez **Cloner depuis GitHub**, puis indiquez le dépôt et un nouveau dossier pour lui. Le clonage utilise les identifiants Git de votre ordinateur.
2. Donnez-lui un **Nom d'affichage** si vous le souhaitez. Sinon, Specrails utilise le nom du dossier.
3. Si le produit a plus d'un dossier, ouvrez **Configuration multi-dépôts** et ajoutez les autres.
4. Choisissez **Ajouter le projet**.

Specrails vérifie d'abord les outils requis. S'il manque quelque chose d'essentiel, le bouton reste désactivé et **Plus d'infos** indique comment l'installer.

Le projet apparaît aussitôt dans la barre latérale, et les missions fonctionnent tout de suite. Si la préparation du projet échoue, sa ligne indique **Échec de la préparation de l'espace de travail — cliquez pour réessayer**.

Ajouter un projet ne modifie pas votre dépôt. Specrails garde ses propres fichiers en dehors ; voir [où vivent vos données](../settings/4-where-your-data-lives.md).

## Démarrer un nouveau projet

Choisissez **Nouveau projet**, donnez-lui un **Nom**, choisissez **Où le créer** et, si vous le souhaitez, remplissez **Que voulez-vous construire ?**. **Créer le projet** crée un dépôt Git vide, l'ajoute comme projet et y ouvre une mission avec votre idée comme premier message. De là, vous définissez avec l'agent ce qu'il faut construire. Si l'agent prévoit plusieurs étapes, le plan peut devenir une [chaîne](../building/4-chains.md) de Specs.

## Le modifier plus tard

Ouvrez **Paramètres du projet ▸ Général ▸ Dépôts et dossiers** pour ajouter, modifier ou détacher des dossiers et choisir la branche d'intégration de chaque dépôt. Un dossier sans Git est **Contexte uniquement** : les agents peuvent le lire, mais aucune Spec ne peut le modifier.

## Plusieurs projets sur un même dépôt

Vous pouvez ajouter un dépôt qu'un autre projet utilise déjà. Les projets sont indépendants : chacun a ses propres Specs, missions et paramètres. Seul le code est partagé. Supprimer un projet laisse les autres intacts.

Ensuite : [repérez-vous](5-the-dashboard-tour.md) et [votre première mission](../missions/1-first-mission.md).
