# La politique de sécurité des agents

Les agents qui construisent une Spec, et les agents des missions, travaillent sans vous demander avant chaque commande. Quelques actions sont trop risquées pour leur être laissées, donc Specrails vérifie chaque appel d'outil d'un agent Claude par rapport à une courte liste d'interdictions avant qu'il ne s'exécute.

## Ce qui est bloqué

| Bloqué | Pourquoi |
| --- | --- |
| Le force-push (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Il réécrit l'historique partagé |
| Pousser vers la branche d'intégration | Le travail n'y arrive que par une pull request qu'une personne fusionne |
| Supprimer une branche distante, ou les branches protégées et les branches autres que celle de la Spec | Les branches appartiennent à leur Spec |
| `git reset --hard` en dehors de la branche propre à la Spec | Il peut détruire le travail de quelqu'un d'autre |
| Fusionner une pull request | C'est vous qui décidez de ce qui est fusionné |
| Les suppressions récursives en dehors du checkout de la Spec et des dossiers temporaires, ou avec une cible impossible à connaître | Seuls les fichiers propres à la Spec peuvent être effacés |
| Lire ou écrire des identifiants comme `~/.ssh`, `~/.aws`, les trousseaux et le coffre de secrets de Specrails | Les agents n'ont jamais besoin de vos clés |
| Modifier les propres fichiers de la politique | Pour qu'un agent ne puisse pas la désactiver |

Tout le reste s'exécute comme avant.

## Ce que vous voyez

L'agent reçoit la raison et continue sans cette action, ou explique ce dont il a besoin. La conversation affiche une ligne **Bloqué par la politique Specrails** avec la règle et la raison, et l'audit des actions des agents enregistre chaque refus (voir [diagnostiquer un problème avec des preuves](../settings/3-telemetry-and-diagnostics.md)).

## Où elle s'applique

- Les agents qui construisent une Spec, chacun dans son propre checkout, et les missions.
- Les agents Claude uniquement. Avec les autres fournisseurs, Specrails voit la commande pendant qu'elle s'exécute et arrête le travail ; la branche et la livraison sont toujours faites par Specrails, pas par l'agent.
- macOS et Linux ; la politique n'est pas encore installée sous Windows.

C'est un garde-fou, pas un bac à sable : il arrête les commandes destructrices courantes, mais il ne rend pas sûr un agent hostile. Si la vérification elle-même échoue, un appel qui ressemble à quelque chose de la liste est quand même bloqué ; les autres appels passent. Continuez à lire la [livraison](3-verification-review-and-delivery.md) avant de la fusionner. Les [règles d'un rail](2-rules-and-limits.md) ajoutent leurs propres limites par-dessus.
