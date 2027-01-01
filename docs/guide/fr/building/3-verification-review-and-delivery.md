# Vérification, revue et livraison

Une Spec est terminée quand Specrails accepte sa livraison, pas quand l'agent le dit. La livraison passe par la même porte, en direct ou seul, et s'arrête à la première étape qui échoue, en disant exactement ce qui manque.

1. **Chaque critère a sa preuve**, ou une note quand c'est à vous d'en juger.
2. **Une vérification complète** du contenu actuel passe, sans nouvel échec.
3. **Une revue indépendante** par rapport à la Spec l'approuve.
4. **Une livraison propre** : Specrails commite le travail, pousse la branche et ouvre une pull request en brouillon.

## La preuve de chaque critère

Pour chaque critère, l'agent note comment il est démontré :

- **Un test** : la commande qui l'exécute. Il doit passer au moment où il est noté, et à nouveau sur le contenu final.
- **Des éléments probants** : une commande dont la sortie le montre, ou une capture. Specrails garde la sortie en dehors de votre dépôt.
- **Une note**, pour un critère que vous jugerez : où regarder et ce que vous devriez voir. La livraison la liste pour vous.

Le lien entre un test et le critère qu'il prouve est conservé dans la Spec, pas dans votre code : vos tests ne portent aucun nom propre à Specrails.

## Vérification

La vérification exécute les vérifications du projet, plus la preuve de chaque critère, sur le contenu tel qu'il est. Chaque échec arrive classé, pour que vous puissiez distinguer ce que le changement a cassé de ce qui était déjà cassé :

| Catégorie | Ce qu'elle signifie | Bloque la livraison ? |
| --- | --- | --- |
| Un échec dû à ce changement | Le changement l'a cassé | Oui |
| Déjà en échec avant | Il échoue de la même façon sur le code de départ | Non ; il est signalé |
| Passé au second essai | Il a échoué, puis passé quand on l'a relancé | Non ; il est signalé |
| N'a pas pu démarrer sur cette machine | Quelque chose manque sur cet ordinateur | Oui ; l'agent répare la machine |

Un contenu qui n'a pas changé depuis la dernière vérification n'est pas vérifié à nouveau : le dernier résultat reste valable. **Dernière vérification**, dans le panneau de la Spec, indique s'il décrit toujours le contenu tel qu'il est maintenant.

Les vérifications du projet sont les commandes de **Paramètres du projet ▸ Commandes de vérification**. Si aucune n'est définie, Specrails utilise les vérifications qu'il trouve dans le dépôt, et sinon celles que propose l'agent ; la livraison le précise. Voir [les vérifications et les règles de votre projet](../settings/7-existing-projects.md).

## Revue

Un autre agent, qui ne peut rien modifier, lit la Spec avec ses amendements et ses décisions, le diff et la preuve de chaque critère. Il peut commencer dès que le travail et ses tests sont écrits, pendant que l'agent qui l'a construit l'essaie encore ; ce qui change ensuite est lu aussi, et rien n'est livré si ce même contenu ne passe pas ses vérifications. Il utilise le modèle que le projet choisit pour les revues ; par défaut, le fournisseur et le modèle de la conversation qui construit la Spec.

Il répond par des constats (`R1`, `R2`…), chacun lié à un critère, une contrainte, quelque chose que personne n'a demandé ou un défaut, et chacun marqué **Bloquant** ou **Note**. Deux choses bloquent : une Spec qui n'est pas respectée, et ce qui nuirait à la personne qui utilise le résultat, même si aucun critère n'en parle (un montant erroné, une commande passée deux fois, quelque chose de perdu ou montré à quelqu'un d'autre, une impasse, une information inventée sur le monde réel). Il vérifie aussi que chaque preuve montre vraiment son critère, qu'aucun amendement ne revoit à la baisse ce qui était demandé, et ce que le changement a touché en dehors de la Spec, comme des tests existants qu'il a modifiés ou supprimés.

Il y a une revue complète, puis jusqu'à deux tours de revue qui ne regardent que ce qui a changé et les constats précédents. Une note ne bloque jamais. L'agent corrige avant de livrer celles qui se règlent en une minute, même quand il construit seul ; les autres vont dans la pull request, avec la raison s'il en a laissé une telle quelle. Si les revues sont épuisées et qu'un constat bloque toujours :

- **En direct**, vous choisissez : **Livrer avec les constats visibles**, ou continuer à travailler avec l'agent.
- **Seul**, le rail livre le brouillon avec les constats listés en haut.

## Livraison

La livraison commite uniquement le travail (aucun des fichiers propres à Specrails), pousse la branche de la Spec et ouvre une pull request en brouillon dans chaque dépôt. Specrails écrit la description à partir de la Spec : chaque critère avec sa preuve, les décisions, les amendements, les réparations en dehors de la Spec, ce qui échouait déjà, ce qui n'est passé qu'au second essai et ce qu'il vous reste à regarder.

- L'agent n'invente rien sur le monde réel dans ce que quelqu'un lira. Une adresse, un numéro de téléphone, un prix ou un texte légal que personne n'a donné reste vide ; la pull request le dit en premier, et on le lit aussi à côté du bouton **Fusionner**. Dites à l'agent ce que c'est, ou écrivez-le vous-même et cliquez sur **C’est rempli**.
- Un dépôt sans remote est livré sur sa branche locale, et la Spec indique laquelle.
- Dans un dépôt qui n'est pas sur GitHub, la branche est poussée et c'est elle la livraison : il n'y a pas de pull request.
- Livrer à nouveau après plus de travail ajoute des commits à la même pull request. L'historique n'est jamais réécrit.
- Quand vous l'avez vu et que vous voulez autre chose, dites-le dans la conversation. Cela entre d'abord dans la Spec, comme un critère avec vos mots, puis c'est construit, vérifié et livré dans la même pull request.
- Un travail fait après une livraison en direct fait apparaître **Livrer à nouveau** sur la Spec. Chaque livraison ouvre un tour de revue de plus, qui regarde ce qui a été corrigé : un constat réglé se ferme au lieu de partir ouvert.
- Après une livraison construite seule, le rail surveille les vérifications de la pull request et les corrige, ou corrige un conflit avec la branche de base, dans la même limite. Quand les vérifications passent, le rail est terminé.

## Fusion {#merging}

Une fois la Spec livrée, son panneau indique si GitHub accepte maintenant sa pull request, et propose **Fusionner**. L'agent ne fusionne jamais : c'est vous qui le faites, d'ici ou sur GitHub.

- **Fusionner** n'est disponible que lorsque chaque pull request de la Spec peut être fusionnée : ses vérifications passent, elle fusionne proprement et le dépôt ne demande rien de plus.
- Après votre confirmation, Specrails fusionne exactement le commit dont les vérifications sont passées (si quelque chose a été poussé depuis, GitHub refuse), marque d'abord la pull request comme prête si elle est en brouillon, et utilise un commit de fusion quand le dépôt le permet. La branche est conservée ou supprimée selon ce que prévoit le dépôt. La Spec se ferme aussitôt.
- Tant qu'elle ne peut pas encore être fusionnée, la ligne indique pourquoi et interroge à nouveau GitHub toutes les trente secondes.
- Ce que son agent peut corriger, le bouton le lui demande, dans la mission propre à la Spec : **Résoudre les conflits** (la branche de base a avancé), **Corriger les vérifications** (une vérification échoue) ou **Mettre à jour** (le dépôt le demande avant la fusion). L'agent intègre la branche de base par une fusion, jamais par un rebase, corrige et livre à nouveau dans la même pull request ; appuyer sur le bouton revient à dire oui à cette livraison. Tant que la pull request n'a pas bougé, la ligne indique que l'agent s'en occupe.
- Une approbation exigée par le dépôt, ou une autre de ses règles, revient à une personne : la ligne l'indique, sans bouton.

Un dépôt sans dépôt distant n'a pas de pull request : **Fusionner** intègre la branche livrée dans celle dont elle est partie, ici, sur votre ordinateur. Elle est intégrée telle qu'elle a été livrée, et rien n'est publié.

- Ce que vous n'avez pas commité reste tel quel. Si vous avez des changements dans les mêmes fichiers, ou un merge en cours, rien n'est touché et la ligne l'indique.
- Quand il y a d'abord quelque chose à résoudre, la ligne donne aussi la commande pour la fusionner vous-même. Une branche que vous fusionnez à la main ferme aussi sa Spec, quelques minutes plus tard.

Une pull request fusionnée sur GitHub ferme aussi sa Spec, quelques minutes plus tard. **Retirer la livraison** ferme la pull request ; le travail reste et la Spec attend, arrêtée, d'être reprise.

Une pull request fermée sur GitHub sans être fusionnée arrête ses Specs quelques minutes plus tard (**Pull request fermée**) : relancez-les pour une nouvelle pull request, ou abandonnez-les.
