# Relire et livrer le changement

Quand une exécution se termine, son travail vous attend dans une livraison. Regardez ce qui a changé et comment cela a été vérifié, puis décidez de son sort. Rien n'atteint votre projet ni GitHub tant que vous ne l'avez pas dit.

## Choisir ce qui arrive à une livraison {#pr-decision}

La carte de livraison affiche un bouton principal pour l'étape suivante et **Relire**, qui ouvre le dossier de revue. Le reste se trouve sous **Plus d'actions**.

| Action | Ce qu'elle fait |
| --- | --- |
| **Créer la PR** | Pousse la branche et ouvre une pull request en brouillon |
| **Publier** | Ouvre la pull request brouillon à la relecture de votre équipe |
| **Intégrer en local** | Fusionne le résultat dans votre branche d'intégration sur cet ordinateur. GitHub n'est pas nécessaire ; vous confirmez d'abord |
| **Changer de branche** | Place la branche dans le dossier de votre projet pour que vous l'essayiez |
| **Abandonner** | Ferme la livraison et renvoie ses specs au backlog. Vous confirmez d'abord |

Specrails ne fusionne jamais une pull request : c'est vous ou vos relecteurs qui le faites dans GitHub.

Une exécution ouvre normalement une nouvelle pull request. Pour ajouter son travail à une pull request déjà ouverte, choisissez **Nouvelle PR** sur le rail avant de lancer et sélectionnez la pull request, ou saisissez son numéro. L'exécution travaille sur cette branche et y pousse. Les pull requests issues de forks ne peuvent pas être utilisées.

## Lire le dossier de revue

**Aperçu** contient le verdict, les boutons de décision et ces sections, quand elles s'appliquent :

- **Points à examiner** : la courte liste de l'IA relectrice : risques, code qu'aucun test ne couvre et vérifications que seule une personne peut faire. Commencez par là.
- **Aperçu de fusion** : si le changement fusionne encore proprement.
- **Regard humain requis** : règles du projet qu'aucune vérification automatique ne peut contrôler.
- **Exigences démontrées** : combien d'exigences de la spec sont prouvées par un test qui passe.
- **Dérivation** : pour un changement construit dans [Intent](6-intent-mode.md), la part que la spec explique.
- **À regarder avant d'accepter** : des avertissements, comme des dépendances qui ne se sont pas installées, un faible score du relecteur, du code sans tests ou **Non vérifié localement**.
- **Ce que vous avez demandé**, **Ce qui a été fait**, **Ce que l'agent a fait** et **Comment cela a été vérifié**. La dernière distingue ce que Specrails a mesuré, ce que l'IA a rapporté et ce que le relecteur a noté.

Lisez avec soin **Ce n'est pas une livraison propre** : le changement a réussi, mais sur des preuves plus faibles. Une vérification a pu échouer puis passer à la relance, une vérification a pu être écartée par votre décision, ou le changement a pu être intégré sans être vérifié de nouveau.

**Modifications** affiche chaque fichier modifié, en disposition **Unifié** ou **Côte à côte**, avec les notes du relecteur sous les lignes qu'elles concernent. Sélectionnez des lignes et choisissez **Demander une modification à l'agent** pour enregistrer la note sur la spec pour sa prochaine exécution. Le bouton **Ouvrir dans** ouvre le fichier dans l'éditeur choisi dans **Paramètres ▸ Code**. Utilisez `j` / `k` pour passer d'un fichier à l'autre, `n` / `p` d'une note à l'autre et `v` pour marquer un fichier comme vu.

Pour faire modifier quelque chose maintenant, choisissez **Demander des changements** dans l'Aperçu et décrivez-le. L'agent continue sur la même branche et met à jour cette livraison. **Jeter ceci** l'abandonne.

## Quand la branche de base a bougé

Specrails vérifie chaque livraison par rapport à sa branche de base telle qu'elle est maintenant, sans toucher à votre dossier. Il vous dit quand le changement est en conflit avec la base, quand il entre en collision avec la livraison d'un autre rail et de combien de commits la base a avancé. Cela nécessite Git 2.38 ou plus récent.

- **Conflits.** Si le dossier propose **Résoudre et vérifier**, un agent résout le conflit dans la copie propre de la livraison et relance les vérifications. La livraison d'origine reste disponible, et c'est toujours vous qui décidez d'intégrer.
- **La base a changé les mêmes fichiers.** **Intégrer en local** s'arrête et indique que le résultat combiné n'a jamais été vérifié. Choisissez **Mettre à jour et vérifier** pour mettre la livraison à jour et la vérifier de nouveau, ou **Intégrer quand même**.

## Intégrer en local avec des modifications non commitées

Vous n'avez pas besoin d'un dossier propre. Les modifications qui ne touchent pas les fichiers livrés restent où elles sont. Les modifications qui se recoupent sont enregistrées dans un stash Git puis remises ensuite. Si leur remise entre en conflit, l'intégration reste, le stash est conservé et la carte propose **Restaurer mes modifications**.

## Garder la pull request au vert {#pr-ci}

Après la création d'une pull request depuis une mission, la conversation propose de surveiller et corriger sa CI. Choisissez **Démarrer**, ou utilisez **Corriger CI / conflits** sur la livraison plus tard. Le loop **Réparer la CI de la PR** attend les vérifications, corrige celles qui échouent, résout les conflits avec la branche de base, vérifie sur votre ordinateur et pousse sur la même pull request jusqu'à ce que les vérifications passent.

Il ne pousse jamais en force, n'affaiblit aucune vérification, ne publie, ne fusionne ni ne ferme la pull request. S'il ne peut pas terminer, il s'arrête et explique pourquoi.

## Quand une exécution vous pose une question {#run-questions}

Une exécution peut s'arrêter pour vous interroger plutôt que de deviner, dans la mission, la liste À traiter, le rail et la fenêtre d'exécution. Cela ne coûte rien pendant qu'elle attend. Les questions habituelles :

- **Une vérification échoue sans cesse**, ou ne passe que parfois : essayer une autre correction, relancer les vérifications ou arrêter.
- **Le relecteur a encore des objections** après les corrections automatiques : autoriser un tour de plus ou arrêter.
- **Le changement fait quelque chose que personne n'a demandé** (Intent) : le garder comme exigence, l'annuler ou revenir dans Intent.
- **Une vérification ne peut pas tourner sur cet ordinateur** : réparer l'ordinateur et la relancer, ou laisser cette vérification de côté. La laisser de côté fait compter la livraison comme une preuve plus faible.

Choisissez une option ou écrivez votre propre réponse.

## Plusieurs dépôts

Chaque dépôt a sa propre livraison et sa propre pull request, et vous décidez pour chacune. Si l'une dépend d'une autre, livrez dans l'ordre : passer en premier est refusé avec **Mergez d'abord les pull requests dont elle dépend**. Vous pouvez tout de même le forcer avec **Livrer quand même**.

## Si une livraison est bloquée

Lisez la raison sur la carte, résolvez-la et utilisez le bouton proposé, comme **Réessayer**. Ne supprimez pas le worktree de l'exécution pour faire disparaître la carte : il peut contenir la seule copie du travail.
