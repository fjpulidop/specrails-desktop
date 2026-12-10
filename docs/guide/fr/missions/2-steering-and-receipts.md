# Mettre en file, orienter et comprendre les vérifications

Vous pouvez préparer le message suivant pendant qu'un agent travaille, ou l'orienter tout de suite. Envoyer un message n'arrête jamais l'agent.

## Mettre en file ou orienter

Envoyer pendant une exécution met le message en file pour le prochain tour. Les messages en attente proposent **Orienter**, la suppression et **Modifier**. Avec la zone de saisie vide, **↑**/**↓** parcourt aussi la file pour modifier un message en attente sur place ; supprimer un message affiche **Annuler** pendant quelques secondes. La modification passe par la zone de saisie, afin que ses références, ses pièces jointes et son brouillon puissent être récupérés. Une fois la remise en cours, ces actions sont désactivées pour éviter de changer une entrée que l'agent a peut-être déjà reçue.

Avec Claude et Codex, l'agent reçoit un message orienté pendant qu'il travaille. Les autres moteurs le reçoivent au prochain point sûr, ou au début du tour suivant. Orienter n'annule pas ce que l'agent a déjà fait.

## Lire les accusés de remise

| Icône | Signification |
| --- | --- |
| Une coche grise | **Envoyé à l'agent** : remise en préparation |
| Deux coches grises | **Transmis à l'agent** : le message est arrivé |
| Deux coches vertes | **Lu par l'agent** : l'agent a confirmé avoir lu le message |

Survolez l'accusé pour son explication. Une réponse ultérieure du modèle ne prouve pas automatiquement qu'une correction a été lue. **Transmission non confirmée** n'est pas rejouée en silence : examinez le message avant de décider quoi renvoyer.

Utilisez **Arrêter** quand vous voulez que l'agent cesse de travailler.

Pour limiter ce que l'agent peut faire seul, changez son [niveau de permission](1-first-mission.md#permission-levels).
