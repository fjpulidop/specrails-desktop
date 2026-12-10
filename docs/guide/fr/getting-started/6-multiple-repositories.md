# Un projet, plusieurs dépôts

Utilisez une spec partagée quand une fonctionnalité traverse plusieurs dépôts, par exemple un endpoint d'API et le client qui l'utilise.

## Définir les limites

Ajoutez les dépôts au même projet dans **Paramètres du projet ▸ Général ▸ Dépôts et dossiers**, nommez-les et choisissez la branche d'intégration de chacun, par exemple `staging`. Les nouveaux rails et les nouvelles missions partent de cette branche, et **Intégrer en local** fusionne dedans. Pour publier aussi le résultat, modifiez un dépôt et activez **Pousser après l'intégration locale**. Dans la spec, sélectionnez les dépôts concernés sous **Dépôts de cette spec**. Une spec sans sélection utilise le dépôt principal. Un lancement peut ajouter du périmètre, mais ne peut pas omettre un dépôt requis par ses specs.

Les worktrees Git des dépôts sélectionnés sont préparés avant le début de l'exécution coordonnée. Chaque référence de fichier et chaque livraison gardent l'identité de leur dépôt. Dans les exécutions sur plusieurs dépôts, les étapes shell personnalisées doivent cibler un dépôt explicitement.

## Accepter le changement complet

La carte de livraison a une section par dépôt. Examinez-les et intégrez-les séparément. La spec partagée ne se termine qu'une fois chaque livraison requise acceptée, y compris un résultat explicite sans changement. Une intégration réussie reste enregistrée si un autre dépôt échoue ; résolvez et réessayez la partie restante.

Git ne peut pas faire de dépôts séparés une seule transaction atomique. Ne supposez pas qu'un dépôt au vert signifie que toute la fonctionnalité est livrée.

Modifier ou détacher un membre est bloqué tant que des specs ou un travail actif y font référence. Détacher ne supprime jamais de fichiers locaux. Voir les [décisions de livraison](../missions/3-review-and-delivery.md).

## Avec Intent

Un [Intent](../missions/6-intent-mode.md) peut aussi travailler dans plusieurs dépôts, chacun dans son propre worktree sur la même branche. Remettre livre une pull request par dépôt. Chaque description contient un bloc « Part of a multi-repository change » qui liste les dépôts frères avec le lien de leur pull request et « Merge after: … ». Fusionner ou publier un dépôt avant ceux dont il dépend est refusé avec **Mergez d'abord les pull requests dont elle dépend** ; vous pouvez tout de même le forcer après confirmation, avec **Livrer quand même**.
