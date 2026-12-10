# Comprendre les rôles des agents {#agents}

Quand un rail exécute Implement, le travail est réparti entre des agents spécialisés. Chacun a une seule mission : vous voyez ainsi où un changement a été planifié, écrit et vérifié.

## Qui fait quoi

| Rôle | Ce qu'il fait |
| --- | --- |
| **Architecte** (`sr-architect`) | Lit la spec et votre code, puis planifie le changement |
| **Développeur** (`sr-developer`) | Écrit le code et les tests |
| **Relecteur** (`sr-reviewer`) | Vérifie le résultat par rapport à la spec et peut le renvoyer |

L'agent avec lequel vous discutez dans une mission est un autre agent. Il explore, crée des specs et lance des exécutions ; ces trois rôles travaillent à l'intérieur d'une exécution.

Chaque rôle reçoit d'abord l'[intent](../missions/6-intent-mode.md) de la spec : pourquoi le changement est voulu et ce qu'il doit accomplir.

## Ouvrir la page Agents

La page Agents appartient à un projet et n'a pas de bouton à elle :

1. Passez sur **Tableau** et choisissez le projet.
2. Appuyez sur **Cmd+4** (**Ctrl+4** sous Windows et Linux).

Elle comporte trois onglets :

- **Profils** : enregistrez les modèles utilisés par les rôles. Voir les [profils](2-profiles-and-the-balanced-default.md).
- **Utilisation** : comment se sont déroulés les jobs de chaque profil.
- **Catalogue** : lisez les trois rôles et ajoutez des [agents personnalisés](4-custom-agents-catalog.md).

Vous n'avez pas besoin de cette page pour travailler avec Specrails. Les rôles sont inclus dans l'application et ne demandent aucune configuration.

## Vérifier le résultat, pas l'étiquette

Le nom d'un rôle ne prouve pas que son travail était bon. Ouvrez le [job](../pipeline/2-the-job-detail-view.md) pour voir chaque étape, les vérifications effectuées et ce que le relecteur a trouvé.
