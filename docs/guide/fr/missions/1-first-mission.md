# Votre première mission

Une mission est une conversation avec un agent à propos de votre projet. Dites ce que vous voulez obtenir ; l'agent regarde le projet, convient avec vous de ce qu'il faut construire et le fait construire.

## Donner à l'agent un brief utile

Choisissez d'abord le projet, puis décrivez le résultat. Par exemple : « Ajoute la récupération de mot de passe. Regarde l'API et le frontend, et mets-toi d'accord avec moi sur ce qui compte comme terminé avant de construire quoi que ce soit. » Mentionnez les limites, le comportement existant et la façon dont vous jugerez le résultat.

L'agent commence par vous interroger sur les utilisateurs, les limites et la façon de savoir que ça marche. Il vous montre ensuite une carte [Intent](6-intent-mode.md) à valider. La pastille **Partir d'un problème** sur l'accueil de la mission lance cet entretien.

Dans la zone de message :

- **@** référence un projet, une spec ou une mission. Si votre projet a plusieurs dépôts, vérifiez le nom du dépôt quand des fichiers portent le même nom.
- **#** référence un job, une exécution ou un identifiant, et aussi des specs.
- **/** affiche les actions disponibles là où vous êtes.
- **+** joint des fichiers ou une capture du navigateur. Ne joignez jamais de mots de passe ni de clés.

## Choisir ce que l'agent peut faire {#permission-levels}

La zone de message affiche le niveau de permission de la mission. **Les nouvelles missions démarrent en Autonome**, le niveau le plus élevé, tant que vous n'en choisissez pas un autre.

| Niveau | Ce que l'agent peut faire seul |
| --- | --- |
| **Observer** | Lire seulement. Rien ne change |
| **Modifier** | Aussi créer et modifier des choses que vous pouvez annuler, comme des specs |
| **Opérer** | Aussi lancer un travail d'IA, qui coûte de l'argent |
| **Autonome** | Aussi supprimer des choses et arrêter des processus, ce que vous ne pouvez pas annuler |

Cliquez sur le niveau, ou appuyez sur **Shift+Tab** dans la zone de message, pour passer au suivant. Passer à Autonome demande une confirmation avec **Passer en Autonome** ; appuyez de nouveau sur **Shift+Tab** pour revenir plutôt à **Observer**. Vous pouvez le changer à tout moment, et le niveau que vous choisissez devient le niveau de départ de vos prochaines missions.

Si l'agent a besoin de plus que ce que le niveau permet, il vous demande de l'élever. Quel que soit le niveau, l'agent n'écrit du code que dans une [session Intent](6-intent-mode.md) ou sur un rail, jamais directement dans le dossier de votre projet.

## De la conversation au travail

Une fois l'intent convenu, choisissez la suite :

- **Explorer** le construit avec l'agent dans une session Intent isolée.
- **Déléguer** demande à l'agent d'écrire la spec que vous relirez, puis un rail la construit. L'agent vous remet une carte de lancement avec le rail, le moteur, le modèle et le loop déjà remplis ; ajustez-la et appuyez sur **Lancer**.

Suivez les étapes au-dessus de la zone de message. Quand le travail est prêt, une carte de livraison apparaît. L'agent qui dit « terminé » n'est pas la fin : regardez ce qui a été vérifié et décidez.

Pendant que l'agent travaille, envoyer un message le met en file pour le prochain tour. Pour corriger l'agent tout de suite, utilisez **Orienter** sur le message en attente. **Arrêter** met fin au tour.

Ensuite : [diriger un agent en cours d'exécution](2-steering-and-receipts.md), puis [relire la livraison](3-review-and-delivery.md).
