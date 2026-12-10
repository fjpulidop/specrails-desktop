# Brouillons, contrats et périmètre figé

Un brouillon est une spec sur laquelle vous travaillez encore. Une fois que vous lancez une spec, l'exécution en garde sa propre copie : modifier la spec plus tard ne change donc pas le travail déjà en cours.

## Brouillons

Choisissez **Enregistrer comme brouillon** dans une conversation [Explore](3-add-spec-explore-mode.md) pour la garder pour plus tard. Le brouillon apparaît sur le tableau avec une étiquette **Brouillon** et peut ne pas avoir encore de priorité. **Continuer l'édition** rouvre la conversation là où vous l'avez laissée. Les brouillons ne sont jamais supprimés automatiquement.

## Le Contract Layer

Le Contract Layer est un ajout facultatif qui rend une spec plus précise pour les agents. Il comporte cinq sections :

- **Contrat de nommage** : les noms exacts à utiliser.
- **Formes de données** : à quoi ressemblent les données.
- **Machine à états** : les états par lesquels passe la fonctionnalité.
- **Invariants** : ce qui doit toujours être vrai.
- **Liste des fichiers touchés** : les fichiers qu'elle doit modifier.

Il aide surtout quand le changement doit s'ajuster étroitement au code existant. Un petit changement indépendant n'en a pas besoin.

Pour l'ajouter, activez **Enrichir avec le Contract Layer** dans **Réglages fins** à la création de la spec, ou choisissez **Max** ou **Desktop** dans [le curseur de contexte](3-add-spec-explore-mode.md#context-scope). En cas d'échec, un message propose **Réessayer**. Dans la spec, un bloc **Contract Layer** indique combien des cinq sections ont du contenu.

Considérez la liste des fichiers comme une proposition, pas comme un fait.

## Modifier une spec déjà en cours d'exécution

Modifier la spec change les exécutions futures, pas celle en cours. Pour corriger un travail déjà fait, utilisez **Demander des changements** sur sa [livraison](../missions/3-review-and-delivery.md) ou [ajoutez un addendum](1-specs-and-the-backlog.md) à la spec. Pour un autre objectif, mettez la spec à jour et relancez-la.
