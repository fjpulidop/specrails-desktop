# De l'Intent à la Spec

Avant que quoi que ce soit soit construit, l'agent écrit ce que vous voulez sous forme d'**Intent**. Quand il est complet et que vous l'avez accepté, vous l'enregistrez comme **Spec** : à partir de là, c'est ce que l'agent construit, et ses critères ne changent que par amendement.

## La carte Intent

Quand l'agent vous a compris, il présente l'Intent. Une ligne au-dessus de la zone de message l'affiche, et le **panneau Spec** s'ouvre de lui-même la première fois. Vous pouvez corriger chaque champ à la main, ou en le disant à l'agent.

| Champ | Ce qu'il contient |
| --- | --- |
| **Titre** | Une ligne qui le nomme |
| **Problème** | Pourquoi cela vaut la peine d'être fait |
| **Résultat** | Ce qui sera vrai une fois terminé |
| **Critères** | Chacun, quelque chose que n'importe qui peut regarder et auquel il peut répondre par oui ou par non |
| **Contraintes** | Ce qui doit être respecté : technique, compatibilité, style |
| **Hors périmètre** | Ce à quoi il ne faut pas toucher |
| **Questions ouvertes** | Ce que l'agent n'a pas pu trancher en lisant le code |
| **Dépôts** | Avec plusieurs dépôts : ceux que son travail modifie |

Un Intent dit quoi et pourquoi, jamais comment. Le comment revient à l'agent. Si vous devez imposer une partie du comment, mettez-la dans **Contraintes**. Dans un projet à plusieurs dépôts, **Dépôts** indique ceux que son travail modifie. L'agent les détecte en lisant le code ; vous les corrigez dans l'Intent, ou dans la Spec enregistrée tant qu'elle n'est pas construite. Sans eux, il n'est ni enregistré ni construit.

## Accepter les critères

Les critères sont à vous. L'agent propose leur formulation, marquée **Rédigé par l'agent** ; aucun ne compte tant que vous ne l'avez pas accepté avec **Accepter** (**Accepter les N en attente** les prend tous). Vous pouvez en modifier, en retirer ou **Ajouter un critère**.

Chaque critère a un type :

- **Vérifiable** : un test ou une preuve le montrera.
- **À vous de juger** : vous seul pouvez dire s'il est rempli, par exemple « ça paraît calme ». Il ne retient jamais une livraison ; la livraison le liste pour que vous le regardiez.

## Régler les questions ouvertes

Répondez à chaque question, ou choisissez **À toi de décider** : l'agent tranchera pendant la construction et notera pourquoi.

## Vérifier avec un lecteur neuf

Avant l'enregistrement, Specrails donne l'Intent à un lecteur neuf : un autre modèle qui n'a pas vu votre conversation, exactement comme le recevrait un agent qui le construit seul. Le lecteur signale les critères vagues, les parties du résultat qu'aucun critère ne couvre et tout ce qu'il devrait deviner. Il peut suggérer de scinder un Intent qui contient deux résultats indépendants.

Chaque remarque se place à côté de ce qu'elle concerne. **Utiliser la suggestion**, **Ajouter comme critère**, réécrivez vous-même, ou choisissez **C'est bien ainsi**. Une remarque qui pose une question a son propre champ de réponse : écrivez votre réponse, ou choisissez **Laissez-le à l’agent**. Dans les deux cas, elle devient l’une des questions ouvertes. L'agent de la conversation voit les mêmes remarques et peut aider à les régler. **Vérifier avec un lecteur neuf** le relit ; après la première lecture, seul ce qui a changé est relu.

## Laisser faire Auto Check

**Auto Check** règle tout pour vous, passe après passe, jusqu'à enregistrer la Spec. Il accepte les critères, laisse toutes les questions à l'agent, applique les suggestions du lecteur et fait relire ce qui a changé. Le bouton indique la passe en cours. Il fait au plus 4 passes, et chacune est un appel au modèle de la mission.

Il lui faut un titre, un problème, un résultat et au moins un critère (et les dépôts, s'il y en a plusieurs). **Arrêter** l'interrompt, tout comme une modification de l'Intent ; ce qui était réglé reste. Si quelque chose ne peut pas être réglé sans vous, il s'arrête et le dit. À la fin, il liste les critères reformulés ou ajoutés et les questions laissées à l'agent : regardez-les avant de construire, car vous ne les avez pas encore lus.

Dans un plan avec plusieurs Intents, **Auto Check des N** fait de même avec tous, dans l'ordre, et enregistre chacun. Si l'un a besoin de vous, il le laisse et passe au suivant ; **Arrêter** met fin à tout le parcours. Chaque ligne indique ensuite ce qui a été réglé dans cette Spec. Il ne lance jamais le plan.

## L'enregistrer

**Avant de pouvoir l'enregistrer** liste ce qui manque : un titre, un problème, un résultat, au moins un critère, des critères en attente de votre accord, des questions ni répondues ni laissées à l'agent, et des remarques du lecteur non réglées. Quand rien ne manque, **Enregistrer comme Spec**.

Une Spec enregistrée reçoit son numéro et apparaît sur le Tableau. Ensuite, construisez-la : **La construire en direct** ou **Lancer sur un rail…**. Voir [en direct ou seul](../building/1-live-or-alone.md). Ou laissez-la enregistrée et construisez-la plus tard.

## Un plan de plusieurs Specs

Pour quelque chose de plus gros, l'agent peut présenter plusieurs Intents dans l'ordre : un plan. Une bande au-dessus de la zone de message l'affiche (**Plan de N Specs**). Chaque Intent est accepté, relu et enregistré comme n'importe quel autre. Une fois tous enregistrés, le plan peut être lancé comme une [chaîne](../building/4-chains.md).

## Des Specs sans conversation

Un assistant connecté via [MCP](../integrations/5-mcp-server.md) peut aussi présenter un Intent. Il passe par les mêmes vérifications, et l'enregistrer reste votre décision. Une Spec plus ancienne sans critères s'ouvre comme un Intent la première fois que vous la construisez.
