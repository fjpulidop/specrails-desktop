# Ajouter un projet et ses dépôts

Un projet est un produit avec un backlog partagé. Il peut contenir un dépôt, plusieurs dépôts, ou des dossiers supplémentaires utilisés seulement comme contexte.

## Choisir comment commencer

Choisissez **Ajouter un projet** dans la barre latérale. Specrails vous demande comment vous voulez commencer :

| Choix | À utiliser quand |
| --- | --- |
| **Projet existant** | Le code est déjà sur votre ordinateur ou sur GitHub |
| **Nouveau projet** | Vous n'avez qu'une idée. Voir [créer un nouveau produit](8-create-a-new-product.md) |
| **En parler dans une mission** | Vous ne savez pas de quels dépôts vous avez besoin. Dites votre objectif à l'agent : il trouve les dépôts adaptés, ou en crée un, et configure le projet avec vous |

## Ajouter un projet existant

1. Dans **Chemin du projet**, choisissez le dossier contenant votre code. Pour le récupérer depuis GitHub, choisissez **Cloner depuis GitHub**, puis indiquez le dépôt et un nouveau dossier pour lui. Le clonage utilise les identifiants Git de votre ordinateur.
2. Donnez-lui un **Nom d'affichage** si vous le souhaitez. Sinon, Specrails utilise le nom du dossier.
3. Si le produit a plusieurs dossiers, ouvrez **Configuration multi-dépôts** et ajoutez les autres.
4. Choisissez **Ajouter le projet**.

Specrails vérifie d'abord les outils requis. S'il manque quelque chose d'essentiel, le bouton reste désactivé et **Plus d'infos** indique comment l'installer.

Le projet apparaît aussitôt dans la barre latérale, et les missions, Intent et les specs fonctionnent tout de suite. En arrière-plan, Specrails prépare ses propres fichiers pour le projet. Si cela échoue, la ligne du projet affiche **Échec de préparation du workspace — cliquer pour réessayer**.

Ajouter un projet ne modifie pas votre dépôt. Specrails garde ses fichiers dans son propre dossier ; voir [où vivent vos données](../settings/4-where-your-data-lives.md).

## Le modifier plus tard

Ouvrez **Paramètres du projet ▸ Général ▸ Dépôts et dossiers** pour ajouter, modifier ou détacher des dossiers et choisir la branche d'intégration de chaque dépôt. Un dossier sans Git est en **Contexte uniquement** : les agents peuvent le lire, mais une exécution ne peut pas y livrer de changements.

## Sélectionner ce qu'une spec peut modifier

Une spec sans sélection modifie le dépôt principal. Sélectionnez chaque dépôt dont un changement a besoin avant de la lancer. Voir [plusieurs dépôts](6-multiple-repositories.md).

## Plusieurs projets sur un même dépôt

Vous pouvez ajouter un dépôt qu'un autre projet utilise déjà. Les projets sont indépendants : chacun a ses propres specs, exécutions et paramètres. Seul le code est partagé. Supprimer un projet laisse les autres intacts.

Ensuite : [repérez-vous](5-the-dashboard-tour.md) et [votre première mission](../missions/1-first-mission.md).
