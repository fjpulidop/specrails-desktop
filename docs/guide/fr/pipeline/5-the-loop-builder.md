# Créer un loop personnalisé réutilisable {#loop-builder}

Un loop est le processus qu'un rail suit : un ensemble d'étapes reliées qui se répète jusqu'à ce que le travail soit fait. **Loops** contient ceux fournis avec l'application, ceux que vous créez et une galerie de modèles. Ils sont partagés par tous vos projets.

## Partir d'un loop existant

- **Intégrés.** **Implement** et **Réparer la CI de la PR** sont fournis avec l'application, ainsi que **Tester sur appareil mobile** avec le plugin de test mobile. Vous pouvez les modifier : après publication, votre version est utilisée partout. **Restaurer l'original** revient à celui fourni avec l'application, et **Dupliquer** en fait une copie séparée. Ils ne peuvent pas être supprimés.
- **Modèles.** Cliquez sur **Utiliser le modèle** pour obtenir une copie, ajustez-la et publiez-la. Par exemple, **Freestyle** confie la spec au modèle en toute liberté, **SDD Quick (OpenSpec)** suit un court processus centré sur la spec, et **Balayage de dérive** compare vos specs au code sans rien changer. Les modèles marqués **Spec requise** s'exécutent sur un rail ; les modèles **Autonome** s'exécutent depuis **Loops**.
- **De zéro.** Cliquez sur **Nouvelle boucle**.

## Le construire

Faites glisser des étapes depuis la liste à gauche et reliez-les. Sélectionnez une étape pour la configurer. Les principaux types sont :

- **IA** : un prompt ou un rôle d'agent qui fait le travail.
- **Vérifier** et **Shell** : lancer vos vérifications ou une commande.
- **Décision** et **Condition** : choisir où aller ensuite. C'est ainsi qu'un loop se répète.
- **Approbation** et **Question** : attendre que vous répondiez.
- **Fin** : se termine en succès ou en échec.

Le chemin que dessinent les flèches est l'ordre des étapes. **Disposer** range le canevas. Un panneau liste les problèmes à corriger, et **Aperçu** montre ce que chaque étape enverra sans rien exécuter.

Un bon loop vérifie son propre travail : après chaque changement, il lance une vérification et, si elle échoue, renvoie l'échec pour qu'il soit corrigé. Donnez à chaque rôle uniquement l'accès dont il a besoin.

## Agents, modèles et effort

Sélectionnez une étape d'agent pour choisir son fournisseur, son modèle et son effort de raisonnement, ou laissez-les vides pour utiliser ceux de la mission ou du rail. Les étapes qui ont le même rôle dans un loop partagent ces réglages.

## Fixer des limites

Ouvrez **Paramètres avancés ▸ Limites d'exécution**, pour qu'un loop ne tourne jamais indéfiniment :

| Limite | Ce qu'elle fait |
| --- | --- |
| **Itérations max** | Combien de fois il peut tourner en boucle |
| **Délai (min)** | Combien de temps toute l'exécution peut durer. 0 signifie aucune limite de temps |
| **Coût max ($)** | S'arrête avant l'étape suivante une fois que l'exécution a coûté ce montant. Il peut le dépasser d'une étape |

## Publier et exécuter

Un loop est un **Brouillon** tant que vous n'appuyez pas sur **Publier**. Pendant que vous modifiez un loop publié, les rails continuent d'utiliser la dernière version publiée. Vous ne pouvez pas modifier ni supprimer un loop pendant qu'il s'exécute.

Les loops publiés qui ont besoin d'une spec apparaissent dans le sélecteur de loop du rail. Les autres démarrent avec **Exécuter**, où vous choisissez le projet, le fournisseur et le modèle, et éventuellement **Mettre en pause et demander à (USD)**, un montant auquel l'exécution vous demande s'il faut continuer.

Dans un projet à plusieurs dépôts, choisissez le dépôt de chaque commande.

Utilisez **Exporter** et **Importer** pour déplacer des loops entre ordinateurs.

## Convertir d'anciens loops

Les loops créés avec le moteur précédent peuvent ne plus démarrer. Si un rail le dit, ouvrez le loop dans **Loops** et choisissez **Convertir vers Core**. Cela enregistre un brouillon ; relisez-le et publiez-le. L'original peut toujours être exporté.

**Vérification de la migration vers Core** apparaît tant que vous avez d'anciens loops. Appuyez sur **Vérifier** pour voir lesquels demandent votre attention. Cela ne change rien.
