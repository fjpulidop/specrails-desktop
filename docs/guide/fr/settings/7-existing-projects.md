# Les vérifications et les règles de votre projet {#existing-projects}

Un projet existant a déjà ses propres tests, ses builds et ses règles écrites. Specrails s'en sert pour vérifier chaque Spec, afin que le travail de l'agent soit tenu au même niveau d'exigence que le vôtre.

## Commandes de vérification

**Paramètres du projet ▸ Commandes de vérification** liste, par dépôt, les vérifications qui contrôlent une Spec : tests, vérifications de types, un build. Chaque [vérification](../building/3-verification-review-and-delivery.md) les lance dans la copie de la Spec, et un échec causé par le changement retient la livraison.

- **Détecter les vérifications du projet** les remplit à partir de ce que le projet définit déjà.
- **Commandes de préparation** s'exécutent avant chaque vérification, dans cette copie, par exemple pour installer un navigateur dont les tests ont besoin. Faites en sorte qu'elles puissent être relancées sans risque.
- Sans commandes, Specrails utilise les vérifications qu'il trouve dans le dépôt, et sinon celles que propose l'agent. La livraison le signale, pour que vous puissiez les enregistrer ici.
- Les commandes écrites sur [un autre de vos ordinateurs](../cloud/2-several-computers.md) ne s'exécutent pas sur celui-ci tant que vous ne les avez pas acceptées ici.

## Règles du projet {#project-rules}

**Paramètres du projet ▸ Règles ▸ Règles du projet** liste les vérifications que votre projet lance déjà (lint, vérifications de types, tests, CI) et chaque règle écrite dans des fichiers comme `CLAUDE.md` ou `AGENTS.md`, classées en :

- **Appliquée** : une vérification la garantit déjà.
- **Automatisable** : une vérification pourrait la garantir.
- **Humaine uniquement** : quelqu'un doit regarder.

Les règles pas encore classées (par exemple juste après l'ajout du projet, quand l'inventaire tourne sans fournisseur) apparaissent comme **Non classée** ; **Relancer l'inventaire** avec un fournisseur configuré les classe. Quand un projet n'a pas encore de commandes de vérification, **Commandes de vérification** propose d'abord les vérifications trouvées ici.

La même section contient **Règles d'un rail** : la limite et les autres règles avec lesquelles démarre chaque nouvelle Spec du projet. Voir [règles et limites](../building/2-rules-and-limits.md).
