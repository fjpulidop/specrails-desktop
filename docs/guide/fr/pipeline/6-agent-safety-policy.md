# La politique de sécurité des agents

Les agents des rails, des loops, des sessions Intent et des missions travaillent sans vous demander avant chaque commande. Quelques actions sont trop risquées pour leur être laissées : Specrails vérifie donc chaque appel d’outil d’un agent Claude par rapport à une courte liste d’interdictions avant qu’il ne s’exécute.

## Ce qui est bloqué

| Bloqué | Pourquoi |
| --- | --- |
| Push forcé (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Il réécrit l’historique partagé |
| Push vers la branche d’intégration | Le travail n’y arrive que par une pull request qu’une personne fusionne |
| Supprimer une branche distante, ou des branches protégées et des branches extérieures à l’exécution | Les branches sont nettoyées avec la livraison |
| `git reset --hard` hors de la propre branche de l’exécution | Il peut détruire le travail de quelqu’un d’autre |
| Fusionner une pull request | C’est vous qui décidez de ce qui est fusionné |
| Suppressions récursives hors du worktree et des dossiers temporaires de l’exécution, ou dont la cible ne peut pas être connue | Seuls les fichiers de l’exécution peuvent être effacés |
| Lire ou écrire des identifiants comme `~/.ssh`, `~/.aws`, les trousseaux et le coffre de secrets de Specrails | Les agents n’ont jamais besoin de vos clés |
| Modifier les propres fichiers de la politique | Pour qu’un agent ne puisse pas la désactiver |

Tout le reste s’exécute comme avant.

## Ce que vous voyez

L’agent reçoit la raison et poursuit sans cette action, ou explique ce dont il a besoin. Le log de l’exécution ou la mission affiche une ligne **Bloqué par la politique Specrails** avec la règle et la raison, et l’audit des actions des agents enregistre chaque refus.

## Où elle s’applique

- Les rails, loops et sessions Intent isolés, chacun dans son propre worktree, et les missions.
- Les agents Claude uniquement. Pour les exécutions Codex, Specrails continue de vérifier la branche et la livraison après chaque tour.
- macOS et Linux ; la politique n’est pas encore installée sous Windows.
- Les exécutions qui travaillent directement dans le dossier de votre projet au lieu d’un worktree ne sont pas couvertes.

C’est un garde-fou, pas un bac à sable : il arrête les commandes destructrices courantes, mais il ne rend pas sûr un agent hostile. Si la vérification elle-même échoue, un appel qui ressemble à un élément de la liste est quand même bloqué ; les autres appels passent. Continuez à examiner la [livraison](../missions/3-review-and-delivery.md) avant de l’accepter.
