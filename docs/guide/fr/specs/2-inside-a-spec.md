# L'intérieur d'une Spec

Une Spec enregistrée garde ce qui a été convenu et, au fil de sa construction, tout ce qui lui est arrivé. Rien d'antérieur n'est réécrit : les nouveaux faits s'ajoutent.

## Ce qu'elle contient

- **Ce qui a été convenu** : titre, résultat attendu, critères et comment chacun se vérifie, vos réponses, ce qui a été décidé en la définissant, problème, contraintes, ce qui est hors périmètre et, avec plusieurs dépôts, où elle est construite. Si vous avez dit oui dans la conversation, vos mots aussi. Voir [de l'Intent à la Spec](../missions/2-from-intent-to-spec.md).
- **Décisions** : ce que l'agent a tranché et que la Spec ne disait pas, chacune avec sa raison (`D1`, `D2`…). Quand l'une remplace une décision précédente, celle-ci reste barrée, avec celle qui l'a remplacée.
- **Amendements** : un critère ajouté, modifié ou retiré, avec sa raison. Ce que vous demandez entre aussitôt, avec vos mots. Ce que l'agent propose en direct attend que vous l'acceptiez ou le refusiez ; seul, il applique l'amendement et l'enregistre.
- **Preuves** : comment chaque critère est démontré, par un test ou par des éléments probants, ou une note que vous jugerez.
- **Vérifications et revues** : la dernière exécution des vérifications du projet et chaque constat de revue.
- **Les règles** sous lesquelles elle est construite, et ce qu'elle a déjà travaillé et dépensé.
- **La livraison** : sa pull request, ou la branche locale.

## Le panneau de la Spec

Dans la conversation qui la construit, la ligne au-dessus de la zone de message ouvre le **panneau de la Spec** : la même image que celle que voit l'agent.

- Chaque critère et où il en est : **Sans preuve**, **Avec preuve**, **Vérifié sur le contenu actuel**, **À vous de juger**, ou **Retiré** par un amendement.
- **Ce qu’il reste avant de livrer** : critères sans preuve, amendements qui vous attendent, constats bloquants, contenu non vérifié ou non relu.
- **Dernière vérification**, **Revue**, **Décisions et amendements**, **Règles et limite** et **Ce qu’a fait le superviseur**.
- **En attente de vous**, en haut : une ligne par chose que vous devez décider.

## Ce que vous pouvez en faire

**Plus d'actions** dans le panneau ou sur son document :

| Action | Ce qu'elle fait |
| --- | --- |
| **Ouvrir sa conversation** | Va à la mission qui la construit |
| **Modifier ses règles** | La limite et les autres [règles](../building/2-rules-and-limits.md) de cette Spec |
| **Ajouter à une chaîne…** | La construit après d'autres, sur la même branche. Voir [les chaînes](../building/4-chains.md) |
| **La fermer** | Son travail est intégré : il ne lui arrivera plus rien |
| **Retirer la livraison** | Ferme sa pull request. Le travail reste et la Spec attend, arrêtée |
| **Abandonner** | Met la Spec de côté. Son travail reste où il est, et elle peut être restaurée |
| **Restaurer** | Fait revenir une Spec abandonnée |

Une Spec livrée propose **Fusionner** une fois que GitHub accepte sa pull request, et se ferme dès qu'elle est fusionnée ; si quelque chose la retient, vous pouvez demander à son agent d'y remédier. Voir [la fusion](../building/3-verification-review-and-delivery.md#merging).

Un jour après qu'une Spec a été fermée ou abandonnée, sa copie de travail est retirée du disque ; ce qui n'était pas commité est d'abord mis de côté sur une branche. Restaurer la Spec et la reconstruire la remet en place. Voir [copies de travail et ports](../building/5-checkouts-and-ports.md).

## Son historique

À la fin du panneau, **Historique** montre ce qui a changé dans la Spec, le plus récent d'abord : qui l'a fait, depuis où, sur lequel de vos ordinateurs, et quoi. Il commence à la première modification faite avec cette version de Specrails.

**Voir cette version** montre ce que la Spec disait alors à côté de ce qu'elle dit maintenant. **Rétablir cette version** fait une nouvelle modification, la vôtre, et rien n'est perdu : un Intent revient en entier ; une Spec enregistrée, seulement dans ses critères, et pas pendant sa construction. Le déroulement du travail (état, preuves, revues, règles, livraison) ne revient jamais. **Créer un nouvel Intent** en commence un autre à partir de cette version ; c'est ce que propose une Spec fermée ou abandonnée.

Si quelque chose a été collé par erreur, **Oublier cette version** efface ce qu'elle disait, et **Effacer l'historique** efface tout. Un amendement garde le texte qu'il a remplacé, et cela fait partie de la Spec, pas de son historique.

Dans un [profil dans le cloud](../cloud/2-several-computers.md), une copie qu'un autre ordinateur a déjà téléchargée et ne met jamais à jour reste hors de portée : si un mot de passe s'y trouvait, changez-le.

## Où elle est conservée

Chaque Spec est un dossier sous `~/.specrails/projects/<project>/specs/`, avec son Markdown et ses éléments probants. Elle n'est pas dans votre dépôt. Voir [où vivent vos données](../settings/4-where-your-data-lives.md).
