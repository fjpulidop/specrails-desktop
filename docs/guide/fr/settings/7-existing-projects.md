# Travailler dans un projet existant {#existing-projects}

Ces fonctions aident les exécutions à respecter un projet qui existe déjà : ce qu'une spec laisse de côté, les questions que l'architecte se pose avant de planifier, les exigences qu'un test prouve réellement, comment décrire du vieux code avant de le changer, et les règles que votre équipe écrit déjà. Si votre Specrails Core n'en prend pas encore une en charge, son interrupteur est désactivé et vous invite à [mettre Core à jour](5-updates.md).

## Hors périmètre

Chaque spec peut lister ce qu'elle ne change volontairement **pas**. Quick et Explore le remplissent pour vous ; dans la fenêtre de la spec, cela apparaît sous la description comme **Hors périmètre**, un élément par ligne, et vous pouvez le modifier comme n'importe quel autre champ. Les agents le voient avec la spec à chaque lancement.

## Questions de l'architecte sur Jira

Dans **Paramètres du projet ▸ Règles ▸ Ancrage dans les projets existants**, activez **Publier les clarifications de l'architecte dans Jira**. Quand une exécution s'arrête parce que l'architecte a besoin d'une réponse, ou continue sur des hypothèses, Specrails les publie en un seul commentaire sur le ticket Jira lié. Répondez à ce commentaire dans Jira : la réponse est ajoutée à la spec comme clarification, et la prochaine exécution de la spec la lit. Vous pouvez toujours répondre à une exécution en pause depuis l'application.

## Exigences démontrées

Quand un test nomme l'exigence qu'il prouve (`[spec:<capability>/<requirement>]` dans son titre), la page de revue affiche **Exigences démontrées X/Y** : quelles exigences un test qui passe prouve, lesquelles n'en ont pas encore, et lesquelles le changement a lui-même touchées. Analytics montre la même chose par loop. Pour faire échouer la CI quand une exigence modifiée n'a pas de test, ajoutez `specrails-core pipeline trace --check --tests-passed` après vos tests.

La bibliothèque de loops propose aussi **Balayage de dérive**, un loop en lecture seule qui compare ce que dit chaque spec à ce que fait le code et liste chaque contradiction. Il ne change rien.

## Baseline au contact

Au même endroit, activez **Baseline au contact** pour qu'un changement qui touche du code qu'aucune spec ne décrit commence par le décrire : des tests du comportement actuel du code, prouvés sur le code inchangé, et une courte spec de ce qui existe. La page de revue affiche **Spec créée là où le travail est passé** avec le module, les exigences et les tests, et son coût est montré à part de celui du changement. Si ces tests échouent sur le code inchangé, l'exécution s'arrête avant de modifier le module et le dit.

## Règles du projet {#project-rules}

**Paramètres du projet ▸ Règles ▸ Règles du projet** liste les vérifications que votre projet exécute déjà (lint, vérifications de types, tests, CI) et chaque règle écrite dans des fichiers comme `CLAUDE.md` ou `AGENTS.md`, classées ainsi :

- **Appliquée** : une vérification la garantit déjà.
- **Automatisable** : une vérification pourrait la garantir. **Créer la spec** la transforme en spec d'un clic.
- **Humaine uniquement** : quelqu'un doit regarder. Elles apparaissent sur chaque page de revue sous **Regard humain requis**.

Les règles que Core n'a pas encore pu classer (par exemple juste après l'ajout du projet, quand l'inventaire s'exécute hors ligne) sont listées comme **Non classée** ; **Relancer l'inventaire** avec un fournisseur configuré les classe.

**Relancer l'inventaire** actualise la liste. Quand un projet n'a pas encore de commandes de vérification, **Paramètres du projet ▸ Commandes de vérification** propose d'abord ces vérifications.
