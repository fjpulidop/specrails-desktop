# Essayer le projet exemple

Le projet exemple vous permet de voir une Spec devenir un changement livré avant de pointer Specrails vers votre propre code. C'est un petit jeu de morpion pour le web, avec trois Specs déjà prêtes.

## Le créer

Tant que vous n'avez aucun projet, **Essayer sur un projet exemple** apparaît à deux endroits : sur l'écran d'accueil du Tableau, et sur la carte **Vos projets et missions** de la visite guidée. Choisissez-le. Avant que quoi que ce soit ne se passe, la boîte de dialogue indique ce qu'elle crée (un petit jeu dans son propre dépôt Git, avec trois Specs), où (par défaut `~/Specrails Samples/tic-tac-toe` ; vous pouvez choisir un autre dossier, et un dossier existant n'est jamais écrasé) et à peu près ce que coûterait d'en construire une. Un montant en dollars n'apparaît que si votre fournisseur facture à l'usage ; avec un abonnement, elle indique qu'il n'y a pas de frais supplémentaires, et un moteur local n'a aucun coût d'API.

Créer l'exemple n'exécute rien et ne coûte rien. Choisissez **Créer le projet exemple** et vous arrivez sur le Tableau.

## Suivre les trois étapes

Une petite carte guide montre le vrai Tableau, une étape à la fois. Vous pouvez la fermer ; la pastille **Projet exemple** la fait revenir.

1. **La Spec.** Chaque Spec dit quoi construire et comment savoir que c'est terminé.
2. **Le rail.** **Exécuter la première spec** la lance sur un rail : un agent la construit seul, prouve chaque critère d'acceptation et la livre. Si continuer l'obligeait à enfreindre une de ses [règles](../building/2-rules-and-limits.md), il s'arrête et dit laquelle.
3. **La revue.** Rien n'est fusionné tout seul. L'exemple n'a pas de dépôt distant : le changement terminé vous attend sur sa propre branche, et **Fusionner**, sur sa Spec, l'intègre. Dans un projet qui en a un, il vous attend sous forme de pull request.

Si aucun fournisseur n'est encore installé et connecté, vous obtenez **Voir une exécution enregistrée** à la place : une rediffusion clairement signalée qui n'exécute rien et ne facture rien. Connectez-vous à un fournisseur, puis choisissez **Vérifier à nouveau** pour la construire pour de vrai.

## Passer à votre propre projet

Le guide se termine par **Ajouter maintenant votre projet**. **Supprimer l'exemple** désenregistre l'exemple ; son dossier reste sur le disque, sauf si vous choisissez aussi de le supprimer, ce qui est irréversible.

## Revoir la visite guidée

Le guide de l'exemple est distinct de la visite guidée. La visite a une partie pour Mission, affichée au premier lancement, et une pour le Tableau, affichée la première fois que vous l'ouvrez. Pour revoir les deux, choisissez **Revoir la visite** dans **Docs** ou dans la palette de commandes (**Cmd/Ctrl+K**), ou **Rejouer la visite** dans **Paramètres ▸ Apparence**.

Ensuite : [ajouter votre projet](4-adding-your-first-project.md).
