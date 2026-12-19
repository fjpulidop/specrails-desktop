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

La revue n'a lieu que sur un contenu qui passe ses vérifications. Un autre agent, qui ne peut rien modifier, lit la Spec avec ses amendements et ses décisions, le diff, la vérification et la preuve de chaque critère. Il utilise le modèle que le projet choisit pour les revues ; par défaut, le fournisseur et le modèle de la conversation qui construit la Spec.

Il répond par des remarques (`R1`, `R2`…), chacune liée à un critère, une contrainte, quelque chose que personne n'a demandé ou un défaut, et chacune marquée **Bloquant** ou **Note**. Il vérifie aussi que chaque preuve montre vraiment son critère, qu'aucun amendement ne revoit à la baisse ce qui était demandé, et ce que le changement a touché en dehors de la Spec, comme des tests existants qu'il a modifiés ou supprimés.

Il y a une revue complète, puis jusqu'à deux tours de revue qui ne regardent que ce qui a changé et les remarques précédentes. Les notes ne bloquent jamais la livraison ; elles vont dans la pull request. Si les revues sont épuisées et qu'une remarque bloque toujours :

- **En direct**, vous choisissez : **Livrer avec les constats visibles**, ou continuer à travailler avec l'agent.
- **Seul**, le rail livre le brouillon avec les remarques listées en haut.

## Livraison

La livraison commite uniquement le travail (aucun des fichiers propres à Specrails), pousse la branche de la Spec et ouvre une pull request en brouillon dans chaque dépôt. Specrails écrit la description à partir de la Spec : chaque critère avec sa preuve, les décisions, les amendements, les réparations en dehors de la Spec, ce qui échouait déjà, ce qui n'est passé qu'au second essai et ce qu'il vous reste à regarder.

- Un dépôt sans remote est livré sur sa branche locale, et la Spec indique laquelle.
- Livrer à nouveau après plus de travail ajoute des commits à la même pull request. L'historique n'est jamais réécrit.
- Après une livraison construite seule, le rail surveille les vérifications de la pull request et les corrige, ou corrige un conflit avec la branche de base, dans la même limite. Quand les vérifications passent, le rail est terminé.

Specrails ne fusionne jamais une pull request : c'est vous ou vos relecteurs qui le faites. Quand elle est fusionnée, la Spec se ferme toute seule. **Retirer la livraison** ferme la pull request ; le travail reste et la Spec attend, arrêtée, d'être reprise.
