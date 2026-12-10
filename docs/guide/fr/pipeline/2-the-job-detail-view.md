# Inspecter une exécution avant de réessayer

Ouvrez une exécution depuis **Jobs**, un rail ou une mission pour voir ce qu'elle fait, ce qu'elle attend de vous et pourquoi elle s'est arrêtée.

## Ce que montre la page

La ligne du haut indique l'état, la durée et l'étape en cours. En dessous se trouvent les onglets :

- **Causes de l'échec**, si l'exécution a échoué. Il indique **Continuer** si vous l'avez arrêtée.
- **Graphe d'exécution** : le chemin suivi par l'exécution. Choisissez une étape pour voir ses tentatives ; **Seulement le chemin suivi** masque le reste.
- **Détail du journal** : chaque étape avec sa sortie. Les vues **Étapes**, **Récit** et **Journal** en montrent plus ou moins. Remontez pour lire, et utilisez **Reprendre le suivi** pour revenir à l'étape en direct.

Un job simple a un seul onglet **Journal** au lieu du graphe. À côté des onglets, **Détails** montre le coût, les tours et les tokens. Le coût est le chiffre réel du fournisseur : il peut donc n'apparaître qu'à la fin.

La page d'une exécution terminée distingue **Implémentation**, **Validation**, **Archivage** et **Livraison**. Une exécution peut se terminer sans que sa spec soit satisfaite : regardez donc **Validation**, et pas seulement si l'exécution a réussi.

## Guider une exécution

- **Mettre en pause** s'arrête après l'étape en cours ; **Reprendre** continue la même exécution. Certaines exécutions ne peuvent pas se mettre en pause.
- **Arrêter l'exécution** y met fin. Le travail est conservé et vous pourrez la continuer plus tard.
- Si l'exécution accepte des instructions, écrivez-en une sous le journal. L'agent la lit à son prochain tour.

Si l'exécution vous pose une question, elle apparaît au-dessus de cette zone, ainsi que dans la liste À traiter et dans la mission. Choisissez une option ou écrivez votre réponse. Il peut s'agir d'une [vérification qui échoue ou d'un changement que personne n'a demandé](../missions/3-review-and-delivery.md#run-questions).

Vous choisissez l'effort de raisonnement avant le lancement, sur la carte de lancement de la mission ou sur le rail, quand le loop et le moteur le permettent.

## Quand une exécution échoue

**Causes de l'échec** dit ce qui s'est passé et où, par exemple des tests échoués, une limite d'usage, un outil manquant, un port déjà utilisé, des tâches inachevées ou un délai dépassé. Si les enregistrements ne le disent pas, il affiche **Cause inconnue**. En dessous figurent les façons de continuer qui peuvent marcher, chacune avec ce qu'elle fait :

| Action | Ce qu'elle fait |
| --- | --- |
| **Continuer** | Garde tout le travail et reprend à l'étape qui a échoué |
| **Continuer vers la revue** | L'envoie en revue, avec ce qui reste sous forme de vérifications à faire pour vous |
| **Modifier la spec et relancer** | Ouvre la spec ; relancez-la après l'avoir modifiée |
| **Réparer l'environnement** | Montre ce dont votre ordinateur a besoin et la commande à lancer |
| **Recommencer** | Relance depuis le début, sans le travail de cette tentative. Elle se trouve dans le menu **⋯** |

Un **port déjà utilisé** n'est pas un échec du changement : arrêtez l'autre processus et relancez.

Sous la carte, **Analyse IA** lit le journal et explique la cause, en citant les lignes qu'elle a utilisées. Elle peut suggérer des choix sous **Choisis comment continuer** ; cliquez sur l'un d'eux, ou écrivez le vôtre avec **Autre instruction…**. C'est l'avis d'une IA : vérifiez donc les lignes qu'elle cite.

Si une exécution s'arrête plusieurs fois de la même façon, la page le dit. Choisissez une autre voie plutôt que de répéter la même.

## Tentatives

Chaque fois que vous continuez, l'exécution devient une nouvelle tentative du même travail. La page montre laquelle vous regardez et vous laisse ouvrir les autres ; seule la dernière compte comme en attente.

Quand Specrails sait comment réparer un échec, il continue une fois de lui-même et le dit. Il ne le fait jamais pour des identifiants, des limites de dépense ou d'usage, ni pour une exécution que vous avez arrêtée. Désactivez cela dans **Paramètres ▸ Fournisseurs d'IA ▸ Continuer les exécutions en échec**.

Pour répéter une partie d'un loop, choisissez une tentative terminée dans le graphe puis **Reprendre à partir d'ici**.

## Exécutions enregistrées

Ouvrez **Exécutions enregistrées** sur la page **Jobs** pour continuer une exécution après la fermeture ou le plantage de l'application. Si une étape a été interrompue pendant qu'elle modifiait des fichiers, regardez d'abord ses changements et choisissez les étapes à continuer. Les étapes terminées ne sont pas répétées.

Les exécutions sont conservées indéfiniment. Pour supprimer les anciennes, ouvrez **Conservation de l'historique**, définissez le nombre de jours, enregistrez, et utilisez **Aperçu du nettoyage** avant **Supprimer les historiques expirés**. Les exécutions actives et les livraisons en attente ne sont jamais supprimées. Le journal et les coûts du job restent toujours.

## Comparer et signaler

Dans **Jobs**, **Comparer 2 jobs** montre deux exécutions côte à côte. Pour signaler un problème, voir les [diagnostics](../settings/3-pipeline-telemetry-and-diagnostics.md).
