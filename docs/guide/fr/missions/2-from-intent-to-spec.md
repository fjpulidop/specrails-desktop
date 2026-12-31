# De l'Intent à la Spec

Dites ce que vous voulez. L'agent regarde votre projet, puis met votre demande par écrit sous forme d'**Intent** : ce que vous pourrez faire, et comment vous saurez que c'est terminé. Vous lisez une carte et vous appuyez sur un bouton. À partir de là, c'est une **Spec** : ce que l'agent construit, et ce à quoi son travail est comparé.

## Ce qui se passe

1. **Vous dites ce que vous voulez**, avec vos mots, dans une mission.
2. **L'agent regarde votre projet.** Tant qu'il définit ce qu'il faut construire, il ne fait que lire : il ne peut rien modifier. Si votre dossier est en retard sur la [branche d'intégration](../building/5-checkouts-and-ports.md) d'où part la construction, il regarde ce que contient cette branche, et la carte vous le dit.
3. **Il présente l'Intent** sur une carte. Une ligne au-dessus de la zone de message l'affiche, et le panneau s'ouvre de lui-même la première fois ; **Échap** le ferme.
4. **Auto Check le lit** d'un œil neuf, et l'agent règle ce qui en ressort.
5. **Vous dites oui.** Inutile d'attendre la fin de la lecture : appuyez, et la suite s'enchaîne dès que l'Intent est lu. S'il en ressort quelque chose que vous seul pouvez trancher, tout s'arrête et la carte vous le dit.

## Ce que dit la carte

| Sur la carte | Ce qu'elle vous dit |
| --- | --- |
| Le titre et la première ligne | Ce que vous pourrez faire quand ce sera terminé |
| **À vous de décider** | Ce que vous seul pouvez trancher, trois questions au plus |
| **Quand ce sera fait** | Les critères : ce qui doit être vrai, une ligne chacun, et comment le vérifier |
| **Ce que je ferai si vous ne dites rien** | Ce que l'agent a décidé pour vous, pourquoi, et l'autre façon de faire |
| **Comment vous le verrez** | La première chose à faire pour le voir fonctionner |
| **Attention** | Au-dessus des boutons : ce qu'on ne peut pas annuler, ou ce que d'autres personnes vont remarquer |
| **Ce qui vient après** | Ce que vous avez demandé et que cet Intent laisse pour plus tard |
| À la fin, replié | **Problème**, **Ce que je laisse de côté**, **Ce qu'il faut respecter**, **Ce que j'ai trouvé** dans le projet et ce qu'a dit **Auto Check** |

Un Intent dit quoi et pourquoi, jamais comment. Si une partie du comment compte pour vous, dites-la : elle va dans **Ce qu'il faut respecter**. Quand un écran change de forme, l'agent ajoute un croquis sans que vous ayez à le demander. Avec plusieurs dépôts, la carte indique aussi ceux que le travail modifie.

## Répondre à ce qu'il vous revient de décider

Chaque question vient avec les réponses qui conviennent à votre projet, et avec un exemple chiffré quand c'est utile. Choisissez-en une, écrivez la vôtre dans **Autre chose…**, ou choisissez **Laisser l'agent décider**. Ce que votre réponse ajoute ou retire se lit juste sous la question. Si elle change quelque chose qui n'était pas préparé, l'agent l'écrit et le tout est relu ; si vous dites oui entre-temps, votre oui attend cette lecture.

Une réponse n'est **Recommandée** que si vos propres mots ou votre projet la demandent, ou si presque tout le monde la choisirait. Si vous ne touchez pas à la question, votre oui retient celle-là, et la carte le dit à côté des boutons. Quand chaque réponse vous donnerait quelque chose de différent, aucune n'est recommandée et la question vous attend : tant que vous n'y avez pas répondu, rien n'est enregistré ni construit.

## Changer ce qui ne vous convient pas

- **Ce que l'agent a décidé** : choisissez l'autre façon, ou écrivez ce que vous voulez à la place. **Laisser comme c'était** revient à ce que l'agent avait décidé.
- **Un critère** : réécrivez-le, retirez-le, ou choisissez **Ajouter un critère**.
- **Tout le reste** : réécrivez-le sur la carte, ou dites-le à l'agent dans la conversation.

Ce que vous changez à la main est relu avant d'être construit. Si l'agent reformule quelque chose que vous aviez écrit, la carte montre ce qui était écrit avant.

Certains critères, vous seul pouvez en juger, par exemple « ça paraît calme ». Ils portent la mention **À vous de juger** et ne retiennent jamais une livraison : la livraison les liste pour que vous les regardiez.

Un Intent peut continuer dans une autre mission : ouvrez-en une et demandez-le par son numéro, par exemple #12. Dès lors il se trouve là-bas, et la mission d'où il vient indique où il est parti.

## Dire oui

Un seul appui suffit pour accepter toute la carte et l'enregistrer comme Spec. Vous n'avez rien à accepter point par point.

- **Construire maintenant** : l'agent la construit dans cette conversation, avec vous.
- **Le laisser se construire seul** : il part sur un rail, dans une mission à lui, et vous passez à autre chose. La mission où vous l'avez défini est archivée et la nouvelle prend sa place. Elle reste s'il y a autre chose en attente, et elle revient si vous annulez. **Limites…** fixe le temps et l'argent qu'il peut utiliser au plus.
- **Enregistrer seulement** : pour la construire un autre jour.

Le dire dans la conversation compte aussi : « vas-y », « laisse-le se construire ». La Spec garde les mots avec lesquels vous avez dit oui.

**Annuler** retire votre oui tant que rien n'est construit. Voir [en direct ou seul](../building/1-live-or-alone.md).

## Ce que fait Auto Check

Auto Check est un second lecteur. Il connaît ce que vous avez écrit, mais pas ce que l'agent vous a répondu. Il lit l'Intent comme le ferait un agent qui devrait le construire seul, et signale ce qui est vague, ce qu'aucun critère ne couvre et ce qu'il devrait deviner. L'agent de votre mission répond aux questions dont la réponse est déjà dans votre projet et corrige le reste ; ce que vous seul savez devient une question sur la carte. Auto Check lit deux fois au plus, et la seconde fois seulement ce qui a changé. Si l'Intent ne peut pas être lu, la carte dit pourquoi et propose **Réessayer**. Quand la cause est passagère, comme une connexion perdue, l'accord que vous avez donné reste valable : la lecture est relancée toute seule, puis tout continue.

Ce qu'il a réglé se trouve à la fin de la carte, sous **Auto Check**. S'il y a encore quelque chose qu'il changerait, choisissez **L'utiliser**, **Laisser l'agent s'en charger** ou **C'est bien ainsi**. Vous pouvez aussi dire oui avec cela en suspens. Si cela apparaît pendant que votre oui attend la lecture, la carte vous le montre d'abord et demande un second appui.

**Lancer Auto Check et l'enregistrer**, dans **Plus d'actions** tant qu'il reste quelque chose à régler, continue sans vous : il retient les réponses recommandées, règle ce qui est signalé et enregistre la Spec. Il ne commence pas à construire, et il s'arrête s'il reste quelque chose que vous seul pouvez trancher.

## Petits changements

Quand l'agent voit qu'il y a peu à faire, la carte indique **Petit changement** et elle est plus courte. Le reste est sous **Détails**, qui indique combien de décisions l'agent a prises pour vous. Il est lu une fois et construit avec moins de cérémonie, mais avec les mêmes garanties : sa propre copie, une preuve pour chaque critère, une revue indépendante et une pull request. **Y regarder de plus près** le traite comme n'importe quel autre.

## Un plan de plusieurs Specs

Pour quelque chose de plus gros, l'agent définit la première partie, que vous pourrez utiliser dès qu'elle sera terminée, et range tout ce que vous avez nommé d'autre dans **Ce qui vient après**. Avec **Définir aussi cela**, sous cette liste, il écrit le reste et vous avez un plan : plusieurs Intents dans l'ordre, à commencer par celui que vous avez sous les yeux, tel que vous l'avez laissé. Vous pouvez accepter celui-là sans attendre les autres. Une seule carte montre les étapes du plan, chacune avec ce que vous pourrez faire quand elle sera terminée, et ce que vous devez décider pour commencer. Ce que demandent les étapes suivantes et ce que l'agent a décidé tiennent chacun sur une ligne, qui s'ouvre. Ouvrez une étape pour la lire en entier ou la modifier. Ce que plusieurs étapes demandent n'est demandé qu'une fois.

**Construire le plan** l'accepte et commence par la première étape, ici avec vous ; les autres suivent seules, l'une après l'autre, comme une [chaîne](../building/4-chains.md). Celle qui a encore besoin d'une réponse de votre part l'attend quand vient son tour. **Le laisser se construire seul** les construit toutes sans vous, et **Enregistrer seulement** les laisse enregistrées.

## Des Specs sans conversation

Un assistant connecté via [MCP](../integrations/5-mcp-server.md) peut aussi présenter un Intent. Il est lu de la même façon, et le oui reste le vôtre. Une Spec plus ancienne sans critères s'ouvre comme un Intent la première fois que vous la construisez.
