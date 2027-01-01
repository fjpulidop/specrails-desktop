# À traiter {#inbox}

Le bouton **À traiter** de la barre de titre (**Cmd+Shift+I**, **Ctrl+Alt+I** sous Windows et Linux) ouvre **À traiter** : tout ce qui vous attend, dans tous les projets. Rien n'y bouge tant que vous ne répondez pas.

## Ce qu'elle liste

| Élément | Ce qui vous attend |
| --- | --- |
| **Un Intent attend votre accord**, **Une question vous attend** | Un Intent, ou tout un plan, a été lu et attend votre oui, ou une réponse que vous seul pouvez donner |
| **Démarrage impossible** | Vous avez dit oui à la construction d'une Spec ou d'un plan, et quelque chose l'a empêchée de commencer. La ligne dit quoi |
| **Spec arrêtée** | Une Spec construite seule s'est arrêtée et indique quelle règle l'a arrêtée. Reprenez-la en direct, relancez-la avec plus de marge ou abandonnez-la |
| **Modification d'un critère demandée** | L'agent demande d'ajouter, de modifier ou de retirer un critère. Acceptez ou refusez |
| **Prêt : attend votre accord** | Une Spec construite en direct a passé toutes les vérifications et attend votre feu vert pour être livrée |
| **Des constats de revue bloquent encore** | Les revues sont épuisées et des constats bloquent toujours. Livrez avec les constats sous les yeux, ou continuez à travailler |
| **Plan terminé** | Toutes les Specs d'un [plan](../building/4-chains.md) sont construites, et ce qu'elles ont livré n'est pas encore fusionné. Vous recevez une seule notification, pour tout le plan. Ouvrez-le pour voir ce qui a été construit et le fusionner |
| **Chaîne en attente d'une Spec arrêtée**, **Chaîne retenue** | Une [chaîne](../building/4-chains.md) ne peut pas continuer tant que vous n'agissez pas |
| **Plus personne ne la construit** | L'ordinateur qui construisait une Spec ou une chaîne n'est plus l'un des vôtres. Vous pouvez [la continuer sur celui-ci](../cloud/2-several-computers.md#continue-here) |
| **Travail en pause** | Une limite de dépense est épuisée : les rails attendent qu'elle se réinitialise ou que vous la releviez. Voir [les limites de dépense](../insights/1-spend-and-limits.md#daily-budget) |
| **Compte non connecté**, **L’agent échoue à chaque fois**, **Git a besoin de vous** | Les Specs construites seules ont besoin d'un agent, ou de Git, et vous seul pouvez régler le problème. La ligne indique quoi faire et vaut pour toutes : faites-le, cliquez sur **Réessayer** et elles [continuent](../building/1-live-or-alone.md#waits) |
| **Connexion perdue · vous attend** | Une mission n'a pas pu joindre son fournisseur d'IA et a cessé d'essayer. Ouvrez-la pour réessayer |

Les éléments sont regroupés par projet. Chaque ligne a un bouton principal, comme **Ouvrir la Spec**, **Ouvrir la chaîne**, **Ouvrir la mission**, **Réessayer** ou **Relever la limite**. **Plus d'actions** propose **Reporter d'1 heure**, **Reporter à demain**, **Terminé**, **Marquer comme lu** ou **Marquer comme non lu**, ainsi que la mise en sourdine du projet. Un élément reporté ou terminé revient tout seul si son état change.

Ce qui vous attend sur un autre de vos ordinateurs n'est pas dans cette liste : cela se voit dans sa Spec ou dans sa mission. Voir [travailler depuis plusieurs ordinateurs](../cloud/2-several-computers.md).

Les mêmes éléments arrivent sur votre téléphone dans [Companion](../integrations/4-mobile-companion.md) et dans tout assistant connecté via [MCP](../integrations/5-mcp-server.md).

Quand Companion est fermé, votre téléphone peut aussi vous dire ce qui vous attend [par le cloud](../cloud/4-phone-and-notices.md#notices).

## Choisir vos notifications {#attention}

Specrails vous prévient quand quelque chose a besoin de vous. La façon dont il vous prévient dépend de l'endroit où vous êtes :

- **Hors de l'application** : une notification système.
- **Dans l'application, ailleurs** : un petit toast.
- **Déjà en train de le regarder** : rien.

Dans **Paramètres ▸ Notifications**, **M'avertir** active ou désactive tout. Sous **M'avertir pour**, choisissez ce dont vous voulez être informé : questions et réponses, revues prêtes (une livraison qui vous attend), échecs (une Spec qui s'est arrêtée ou ne peut pas continuer sans vous), limites de dépense, et travail terminé pendant votre absence.

Vous pouvez aussi ajouter un son, masquer le **Badge du Dock** (le nombre d'éléments À traiter que vous n'avez pas vus) ou désactiver un projet. Les éléments d'un projet mis en sourdine s'affichent toujours dans À traiter.
