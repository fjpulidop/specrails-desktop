# Construire une Spec en direct ou seul

Un agent construit une Spec, du début à la livraison, dans la conversation propre à la Spec. Il travaille dans sa propre copie du code, sur sa propre branche, jamais dans le dossier de votre projet. Il peut lire, planifier, écrire du code, lancer le projet et ses tests, et utiliser des sous-agents. Ce qui change, c'est si vous êtes là.

## En direct

Choisissez **Construire maintenant**, sur l'Intent ou sur une Spec enregistrée. Vous restez dans la conversation (le panneau indique **Avec vous**) et l'agent vous demande avant :

- d'amender un critère,
- de corriger quelque chose en dehors de la Spec,
- d'ouvrir la pull request : quand tout passe, **Tout passe. La livrer ?** attend votre **Livrer**.

Il pose les questions sur les doutes qui changeraient le résultat. Ce que vous demandez en chemin entre dans la Spec avec vos mots, et se vérifie comme le reste. Par défaut, il n'y a aucune limite de temps ni de dépenses : vous regardez.

## Seul, sur un rail

Choisissez **Le laisser se construire seul**. Un Intent part directement sur un rail avec les règles du projet ; **Limites…** vous les montre d'abord. Sur une Spec enregistrée, **La laisser se construire seule…** ouvre la boîte de dialogue : la **limite** de la Spec (le temps maximal pendant lequel l'agent peut travailler et le maximum qu'il peut dépenser) et les autres règles sous **Plus de règles**. **Lancer** la démarre (le panneau indique **Sur un rail**).

Si vous avez plusieurs ordinateurs et que le projet est dans un profil dans le cloud, la boîte de dialogue propose aussi **Où** : cet ordinateur ou [un autre des vôtres](../cloud/3-ask-another-computer.md#where).

Personne n'est présent, donc l'agent ne demande pas : il décide et note pourquoi, corrige tout ce qui le sépare de la livraison, et livre lui-même. Un **superviseur** le fait avancer dans le respect des [règles](2-rules-and-limits.md) de la Spec :

- Un tour qui se termine sans livraison : il dit à l'agent de continuer.
- La plus grande partie de la limite utilisée : il dit à l'agent d'aller vers une livraison.
- Le même échec encore et encore : d'abord un avertissement pour changer d'approche, puis un arrêt.
- Il manque pour l'instant quelque chose dont l'agent a besoin, comme la connexion ou de la marge dans le forfait du fournisseur : il attend, réessaie et reprend de lui-même.
- L'application redémarre : le rail reprend.
- Après la livraison, les vérifications de la pull request échouent ou elle ne fusionne plus proprement : il réveille l'agent pour les corriger.

**Ce qu’a fait le superviseur**, dans le panneau de la Spec, liste chacune de ces actions, une ligne chacune.

Deux rails travaillent en même temps, sauf si vous choisissez un autre nombre, jusqu'à quatre, dans **Rails simultanés** (**Paramètres**). Les autres affichent **En attente d’une place** jusqu'à ce qu'il s'en libère une.

## Pendant qu'un rail attend {#waits}

Ce qui est passager n'arrête pas une Spec. Elle affiche **En pause** et pourquoi, avec l'heure de son prochain essai, et continue d'elle-même dès que son agent obtient une réponse :

| Ce qu'elle indique | Ce qu'elle attend |
| --- | --- |
| **En pause : limite d’utilisation** | De la marge dans le forfait du fournisseur |
| **En pause : pas de connexion** | Le réseau |
| **En pause : service indisponible** | Le service du fournisseur |
| **En pause : compte non connecté** | Que vous vous connectiez : [À traiter](../getting-started/7-the-inbox.md) indique quoi faire |
| **En pause : l’agent échoue** | Que son agent fonctionne à nouveau. Au bout d'une demi-heure, À traiter vous le signale |
| **En pause : limite de dépense** | Qu'une [limite de dépense](../insights/1-spend-and-limits.md#daily-budget) se réinitialise, ou que vous la releviez |

Elle réessaie au bout d'une minute, puis de moins en moins souvent, et au moins toutes les demi-heures. Une seule Spec essaie pour toutes celles qui attendent la même chose. **Réessayer** lance un essai tout de suite.

Le temps d'attente ne compte pas dans la limite, pas plus que les heures où votre ordinateur est en veille. Tant qu'elle attend quelque chose qui revient tout seul, Specrails garde l'ordinateur éveillé, six heures au maximum. Un portable fermé se met quand même en veille, et les rails continuent quand vous l'ouvrez.

Une Spec terminée qui ne peut pas être livrée, parce qu'il n'y a pas de connexion ou que Git vous demande de vous connecter, garde son travail et est livrée dès que possible.

## Passer de l'un à l'autre

- **Du direct au seul** : **Le laisser continuer seul…**. Même conversation, même copie ; l'agent continue sans demander.
- **Du seul au direct** : écrivez dans sa conversation, ou choisissez **Travailler avec lui en direct**. Le superviseur cesse de pousser et l'agent vous répond. Si vous écrivez seulement, et que personne n'écrit plus pendant une demi-heure, l'agent continue seul ; avec **Travailler avec lui en direct**, il reste avec vous.

## Quand un rail s'arrête

Une Spec construite seule ne s'arrête que lorsqu'une règle l'arrête, ou quand elle a besoin de quelque chose que seule une personne possède (une clé, un compte, une permission). Elle s'arrête proprement : l'agent note où il en est, le travail reste dans sa copie, et la Spec indique **Arrêtée par** et la règle. Si son dernier tour a échoué, elle indique aussi ce que le fournisseur a répondu. À traiter l'affiche, avec trois choix :

- **La reprendre en direct** : continuer avec l'agent dans la conversation.
- **Relancer avec plus de marge…** : lui donner ce qui lui manquait, comme une limite plus haute, et la relancer. Elle reprend là où elle s'est arrêtée : le même travail, les mêmes décisions et les mêmes constats.
- **Abandonner** : mettre la Spec de côté. Son travail reste et elle peut être restaurée.

## La liste des rails {#rails-list}

**Rails** liste chaque Spec que l'agent construit seul : sur la moitié droite du Tableau, et dans le panneau latéral d'une mission. Chaque ligne montre son état (**En attente d’une place**, **Travaille seul**, **Livraison en cours**, **Surveillance des checks**, **En pause** et pourquoi, avec **Réessayer**, **Livrée** ou **Arrêtée**), le temps et la dépense par rapport à sa limite, et la dernière ligne du superviseur. Cliquez sur une ligne pour ouvrir sa conversation. Une Spec qui fait partie d'une chaîne apparaît plutôt sur la carte de sa chaîne, avec les mêmes informations.
La liste a deux onglets. **Actifs** montre ce qui est en cours, vous attend ou reste à fusionner, et les plans pas encore lancés. **Archivés** montre ce qui est terminé ou annulé, le plus récent en premier : cliquez sur une chaîne pour voir ses Specs. Tout passe de l'un à l'autre tout seul.

Quand un rail livre ou s'arrête, demande à amender un critère ou a besoin que vous vous connectiez, vous recevez une notification sur le bureau, et sur votre téléphone tant que Companion est ouvert.

Quand Companion est fermé, votre téléphone peut vous prévenir [par le cloud](../cloud/4-phone-and-notices.md#notices).
