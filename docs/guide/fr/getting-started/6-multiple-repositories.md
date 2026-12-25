# Un projet, plusieurs dépôts

Utilisez une seule Spec quand un changement traverse les frontières entre dépôts, comme un endpoint d'API et le client qui le consomme.

## Définir les frontières

Ajoutez les dépôts au même projet dans **Paramètres du projet ▸ Général ▸ Dépôts et dossiers**, nommez-les et choisissez la branche d'intégration de chacun, par exemple `staging`. Les branches d'une Spec en partent, et ses pull requests y arrivent.

## Dire où va le changement

Dans un projet à plusieurs dépôts, un Intent indique ceux qu'il modifie, et l'agent peut en ajouter un autre s'il en a besoin. Vérifiez-les avant d'enregistrer la Spec. Le même chemin dans deux dépôts n'est pas le même fichier.

## Construire et livrer

Quand la Spec est construite, chaque dépôt reçoit sa propre copie, toutes avec le même nom de branche. La vérification exécute les vérifications propres à chaque dépôt. La livraison ouvre une pull request par dépôt. Voir [copies de travail et ports](../building/5-checkouts-and-ports.md).

Git ne peut pas faire de dépôts séparés un seul changement atomique. Fusionnez les pull requests dans l'ordre où elles dépendent les unes des autres, et ne supposez pas qu'un dépôt au vert signifie que tout le changement est intégré.

Détacher un dépôt du projet ne supprime jamais ses fichiers locaux.
