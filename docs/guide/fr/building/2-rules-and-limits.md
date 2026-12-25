# Règles et limites

Une Spec construite seule, c'est la Spec plus ses règles, et rien de plus. L'agent tranche tout le reste lui-même ; si continuer impliquait d'enfreindre une règle, il s'arrête et dit laquelle. Vous seul changez les règles : l'agent qui construit la Spec ne le peut pas.

## Les règles d'un rail

| Règle | Ce qu'elle signifie | Par défaut |
| --- | --- | --- |
| **Limite** | Le temps maximal pendant lequel l'agent peut travailler et le maximum qu'il peut dépenser sur cette Spec. Le temps passé à attendre une limite d'utilisation ou le réseau ne compte pas | Quatre heures de travail, aucune limite de dépenses |
| **La machine** | Pas de sudo, pas de configuration système, pas de téléchargements à l'aveugle, pas d'identifiants. Il installe des outils pour l'utilisateur actuel uniquement | Stricte |
| **Ne pas baisser la barre** | Il ne réussit jamais en supprimant ou en désactivant des tests ni en abaissant un seuil. Un test faux est corrigé, et il le dit | Activée |
| **Ce que seule une personne possède** | Clés, comptes, paiements, permissions d'autrui. Il s'arrête et dit ce dont il a besoin | Il s'arrête |
| **Aucun progrès** | Le même échec encore et encore : d'abord un avertissement pour changer d'approche, puis il s'arrête | Un avertissement à la troisième répétition, un arrêt à la sixième |
| **Échec de Specrails** | Quand c'est Specrails lui-même qui échoue, il réessaie, puis s'arrête. Il ne contourne jamais le problème | Une nouvelle tentative |

Les mêmes règles s'appliquent en direct, sauf qu'en direct il n'y a aucune limite de temps ni de dépenses, à moins que vous n'en fixiez une.

## Les modifier pour une Spec

Chaque règle peut être modifiée pour une Spec : avant qu'elle parte sur un rail (**Limites…** sur l'Intent, **La laisser se construire seule…** sur une Spec enregistrée), avec **Relancer avec plus de marge…**, ou avec **Modifier ses règles**. Quelques exemples :

- **Limite** : plus, moins, ou aucune.
- **La machine** : **Autorisé pour cette Spec uniquement**, une ligne par installation ou accès dont elle a besoin. Autorisez quelque chose de précis plutôt que d'assouplir toute la règle : c'est votre ordinateur et personne ne regarde.
- **Ne pas baisser la barre** : désactivée, pour une Spec qui supprime une fonctionnalité et ses tests.
- **Ce que seule une personne possède** : **Fourni à l’avance**, une ligne par chose dont elle aura besoin et où la trouver.
- **Aucun progrès** : modifiez **Avertir à** et **Arrêter à**, ou désactivez-la.
- **Échec de Specrails** : plus de **Nouvelles tentatives**.

Chaque changement est inscrit dans la Spec, marqué **modifiée pour cette Spec**, et apparaît dans sa pull request.

## Les valeurs par défaut du projet

Chaque nouvelle Spec démarre avec les règles du projet. Modifiez-les dans **Paramètres du projet ▸ Règles ▸ Règles d’un rail**, ou cochez **Utiliser aussi ces règles pour les prochaines Specs de ce projet** quand vous en lancez une. **Revenir à celles de Specrails** rétablit les valeurs par défaut.

## Limites de dépenses

La limite de la Spec ne vaut que pour cette Spec. Les [limites de dépenses](../insights/1-spend-and-limits.md#daily-budget) quotidiennes, hebdomadaires et mensuelles, pour le projet et pour toute l'application, s'appliquent au-dessus. Tant que l'une d'elles est épuisée :

- Les rails attendent (**En attente de la réinitialisation ou du relèvement d’une limite de dépenses.**) et reprennent d'eux-mêmes dès qu'elle se réinitialise ou que vous la relevez.
- Lancer une Spec seule est refusé.
- La construction en direct continue : vous êtes là.

## Les garde-fous qui ne changent jamais

Certaines choses ne sont pas des règles mais la façon dont Specrails est fait, en direct ou seul : pendant la définition, l'agent ne peut rien modifier ; il ne construit que dans son propre checkout ; il ne peut pas enregistrer une Spec, modifier ses règles, marquer un critère comme rempli sans une preuve qui passe, ni approuver sa propre revue ; et seul Specrails commite, pousse et ouvre la pull request. Voir aussi la [politique de sécurité des agents](6-agent-safety-policy.md).
