# Mettre en file, orienter et lire les accusés

Vous pouvez préparer le message suivant pendant qu'un agent travaille, ou l'orienter tout de suite. Envoyer un message n'arrête jamais l'agent.

## Mettre en file ou orienter

Dans une mission d'un projet, ce que vous écrivez pendant que l'agent travaille s'ajoute à ce qu'il fait : il lit votre message à sa prochaine étape, sans s'arrêter. Pour laisser un message pour le tour suivant, commencez-le par `/queue`. Dans une mission sans projet, ce que vous envoyez pendant que l'agent travaille attend le tour suivant.

Les messages en attente proposent **Orienter**, la suppression et **Modifier**. Quand la zone de message est vide, **↑**/**↓** parcourt aussi la file pour modifier un message en attente sur place ; supprimer un message affiche **Annuler** pendant quelques secondes. Une fois la remise en cours, ces actions sont désactivées pour éviter de changer une entrée que l'agent a peut-être déjà reçue.

Avec Claude et Codex, l'agent reçoit un message orienté pendant qu'il travaille. Les autres moteurs le reçoivent au prochain point sûr, ou au début du tour suivant. Orienter n'annule pas ce que l'agent a déjà fait.

Écrire dans la conversation d'une Spec que l'agent construit seul la ramène en direct : l'agent vous répond et cesse de continuer de lui-même. Voir [en direct ou seul](../building/1-live-or-alone.md).

## Lire les accusés de remise

| Icône | Signification |
| --- | --- |
| Une coche grise | **Envoyé à l'agent** : remise en préparation |
| Deux coches grises | **Transmis à l'agent** : le message est arrivé |
| Deux coches vertes | **Lu par l'agent** : l'agent a confirmé avoir lu le message |

Survolez l'accusé pour son explication. Une réponse ultérieure du modèle ne prouve pas automatiquement qu'une correction a été lue. **Transmission non confirmée** n'est pas rejouée en silence : examinez le message avant de décider quoi renvoyer.

## Clavier et commandes

**Échap** interrompt le tour en cours : une notification propose **Annuler** un instant, et un second **Échap** l'arrête tout de suite. **⌘↵** (Ctrl+Entrée sous Windows et Linux) envoie même avec un menu ouvert, et **⌘K** (Ctrl+K) remet le curseur dans la zone de message.

Tapez **/** au début de la zone de message pour les commandes : `/model`, `/effort`, `/plan`, `/compact` (ou `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` et `/help`. Tout autre texte commençant par **/** est envoyé à l'agent tel que vous l'avez tapé. Tapez **@** pour mentionner un fichier ou une Spec : `@spec:` et `@file:` restreignent la liste, et les lettres doivent seulement être dans l'ordre (`@agcomp` trouve `AgentComposer.tsx`).

Pendant que l'agent travaille, ce qu'il écrit s'affiche à mesure qu'il l'écrit, et ce qu'il fait entre deux textes tient sur une seule ligne : ce qu'il a lu, exécuté et modifié, et le temps que cela a pris. Ouvrez-la pour voir chaque étape avec son entrée et sa sortie. Les modifications de fichiers y affichent leurs changements.

Une longue réponse qui arrive d'un seul coup reste sur sa première ligne, pour que vous la lisiez depuis le début ; **Aller à la fin** vous emmène en bas. Si vous remontez, la conversation reste là où vous l'avez laissée. Les images s'affichent dans la conversation : celles que vous joignez, dans votre message, et celles que l'agent montre parmi les fichiers de votre projet, dans sa réponse. Cliquez sur une image pour la voir en entier.
