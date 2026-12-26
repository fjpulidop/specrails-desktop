# Votre première mission

Une mission est une conversation avec un agent à propos de votre projet. Vous dites ce que vous voulez ; l'agent lit le projet, le définit avec vous sous forme de Spec, et le construit.

## En démarrer une

Choisissez **Nouvelle mission**, ou **Nouvelle Spec** sur le Tableau : les deux ouvrent une conversation dans le projet. Avant d'envoyer, vérifiez :

- **Le projet** sur lequel l'agent travaille.
- **L'agent** : Claude, Codex, Gemini, Kimi ou un [moteur local](../integrations/1-ai-providers.md), avec son modèle et son effort. Chaque mission garde les siens ; vous pouvez les changer à tout moment, et `/model` et `/effort` le font depuis la zone de message.

## Donner à l'agent un brief utile

Décrivez le résultat, pas la solution. Par exemple : « Les utilisateurs qui oublient leur mot de passe ne peuvent plus se reconnecter. Je veux qu'ils s'en sortent seuls, sans avoir à nous écrire. » Mentionnez les limites, le comportement existant et la façon dont vous jugerez le résultat.

Dans la zone de message :

- **@** référence un fichier ou une Spec ; `@spec:` et `@file:` restreignent la liste. Si votre projet a plusieurs dépôts, vérifiez le nom du dépôt quand des fichiers portent le même nom.
- **/** affiche les commandes : `/model`, `/effort`, `/plan`, `/compact` (ou `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` et `/help`.
- **+** joint des fichiers ou une capture du navigateur. Ne joignez jamais de mots de passe ni de clés.

## De la conversation à la Spec

Pendant que vous définissez ce qu'il faut construire, l'agent ne fait que lire : il peut regarder votre code mais pas le modifier. Quand il en sait assez, il vous montre un **Intent** sur une carte : ce qui sera vrai quand ce sera terminé, ce qu'il vous revient de décider et ce qu'il fera si vous ne dites rien. Vous changez ce que vous voulez et vous dites oui une seule fois. Voir [de l'Intent à la Spec](2-from-intent-to-spec.md).

Votre oui l'enregistre comme Spec et lance sa construction. **Construire maintenant** le fait dans cette même conversation, avec vous ; **Le laisser se construire seul** le laisse sur un rail, et vous continuez ici avec autre chose. Voir [en direct ou seul](../building/1-live-or-alone.md).

## Pendant que l'agent travaille

Dans une mission d'un projet, un message envoyé pendant que l'agent travaille lui parvient à sa prochaine étape. Pour en laisser un pour le tour suivant, commencez-le par `/queue`. **Échap** interrompt le tour. Voir [mettre en file et orienter](3-steering-and-receipts.md).

**Plan** montre la liste de tâches de l'agent au fur et à mesure qu'il avance. Ce que l'agent écrit s'affiche à mesure qu'il l'écrit, et ce qu'il fait entre deux textes tient sur une seule ligne que vous pouvez ouvrir.

Ensuite : [de l'Intent à la Spec](2-from-intent-to-spec.md).
