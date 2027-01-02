# Les Specs et le Tableau {#specs-backlog}

Une Spec est l'accord sur un changement : le problème, le résultat attendu et les critères d'acceptation. Les Specs de votre projet forment une seule liste, partagée par les missions et le Tableau.

## D'où vient une Spec

Chaque Spec naît d'une conversation. **Nouvelle Spec** sur le Tableau (**⌘↵**) ouvre une nouvelle mission dans le projet ; l'agent écrit l'[Intent](../missions/2-from-intent-to-spec.md), et votre oui l'enregistre. Un Intent qui attend votre oui s'affiche déjà sur le Tableau.

## Son état

Chaque carte montre l'état de sa Spec :

| État | Ce qu'il signifie |
| --- | --- |
| **Intent** | Attend votre oui |
| **Enregistrée** | Prête à être construite |
| **En construction** | Un agent la construit avec vous. Celle qu'il construit seul montre l'état de son [rail](../building/1-live-or-alone.md#rails-list), par exemple **Travaille seul** |
| **Arrêtée** | Construite seule, elle s'est arrêtée ; la carte indique quelle règle l'a arrêtée |
| **Livrée** | Sa pull request est ouverte |
| **Fermée** | Son travail est intégré : la pull request a été fusionnée, ou vous l'avez fermée |
| **Abandonnée** | Mise de côté ; elle peut être restaurée |

Une Spec d'une [chaîne](../building/4-chains.md) indique sa place dans celle-ci, par exemple **2/3**. Choisissez un état au-dessus du tableau pour ne voir que ces Specs.

Une carte suit sa Spec. Déplacer une carte à la main ne déplace sa Spec que lorsque cela a un sens : vers abandonnée, ou vers fermée quand elle est livrée. Les autres déplacements sont refusés, car une Spec change d'état au fil de sa construction.

## Ouvrir une Spec

Cliquez sur une carte pour lire la Spec comme un document : le problème, le résultat attendu et les critères, les décisions et les amendements, la preuve de chaque critère, les constats de revue, les règles qu'elle avait, sa pull request et un lien vers sa conversation. Voir [l'intérieur d'une Spec](2-inside-a-spec.md).

## Organiser le tableau

Cherchez par titre, numéro ou étiquette, affinez la liste avec **Filtres** et enregistrez la disposition avec **Vues**.

Pour agir sur plusieurs Specs à la fois, sélectionnez-les avec `x`, Ctrl/Cmd-clic ou Maj-clic. Une barre vous permet de les étiqueter, de leur donner une priorité ou de les supprimer.

## Supprimés récemment {#recently-deleted}

Supprimer une Spec ou changer ses étiquettes se fait tout de suite, sans confirmation. Un message **Annuler** apparaît pendant quelques secondes, et **Cmd/Ctrl+Z** fait la même chose.

Une Spec ou une mission supprimée reste dans **Paramètres du projet ▸ Supprimés récemment** pendant 30 jours. Vous pouvez l'y restaurer ou la supprimer définitivement. Supprimer une Spec en construction arrête sa construction. Sa chaîne continue sans elle, et elle y retrouve sa place si vous la restaurez. Supprimer n'est pas abandonner : une Spec abandonnée reste sur le Tableau, avec son travail.
