# Choisir un loop et suivre son rail

Un rail est la voie où les specs sont construites. Son loop est le processus qu'il suit, et chaque lancement est une exécution. Une mission peut lancer des rails pour vous ; sur le Tableau, vous les lancez vous-même.

## Lancer un rail

1. Faites glisser une spec sur un rail, ou appuyez sur `M` sur une carte ciblée et choisissez le rail.
2. Vérifiez le moteur, le modèle et le loop. Si le projet a plusieurs dépôts, vérifiez-les aussi.
3. Appuyez sur **Lancer**.

Dans un dépôt Git, chaque exécution travaille dans sa propre copie isolée : plusieurs rails peuvent donc tourner en même temps sans toucher à votre dossier. Dans un dossier sans Git, l'exécution travaille directement sur vos fichiers et il n'y a pas de pull request.

Les specs d'un même rail sont construites ensemble en une seule exécution. Mettez les specs indépendantes sur des rails séparés. **Ajouter un rail** en crée un autre, et **Tout lancer** démarre chaque rail prêt après votre confirmation.

## Ce qu'un rail exécute {#rail-loops}

Le loop à choisir pour une spec est **Implement** :

1. Un architecte planifie le changement.
2. Un développeur le construit.
3. Specrails lance les vérifications de votre projet.
4. Un relecteur compare le résultat à la spec.

Si les vérifications ou le relecteur trouvent un problème, un correcteur le corrige et ils regardent de nouveau. Quand tout passe, le travail devient une [livraison](../missions/3-review-and-delivery.md) sur laquelle vous décidez.

Le sélecteur liste aussi vos propres loops, y compris ceux que vous ajoutez depuis la [galerie de modèles](5-the-loop-builder.md). Si la spec a un [triage](../specs/1-specs-and-the-backlog.md#triage) et que vous n'avez pas choisi de loop, le rail démarre avec celui qui est recommandé.

Trois autres loops sont fournis avec l'application mais ne se choisissent pas sur un rail :

- **Réparer la CI de la PR** répare une pull request. Il démarre depuis **Corriger CI / conflits** sur une livraison, depuis une proposition d'une mission, ou depuis **Exécuter sur une PR…** dans **Loops**.
- **Tester sur appareil mobile** ouvre votre application sur un appareil. Il nécessite le plugin Tapflow, et démarre après une livraison ou depuis **Loops**.
- La [remise d'un Intent](../missions/6-intent-mode.md#intent-hand-off) démarre quand vous appuyez sur **Remettre**.

## Prévision de durée et de coût {#launch-forecast}

Avant de lancer, le rail indique combien de temps durent en général des exécutions comme celle-ci et ce qu'elles coûtent, par exemple *En général 6–9 min · 2–4 $ pour ce type d'exécution*. Cela vient de vos propres exécutions terminées dans ce projet avec le même moteur. Tant qu'il n'y en a pas au moins cinq, il affiche **Pas encore assez d'historique**. Le coût n'apparaît que si le moteur facture à l'usage. C'est une estimation, pas une facture.

**Peut se mettre en pause au budget** signifie que cette exécution pourrait atteindre l'une de vos [limites de dépense](../insights/1-analytics-and-cost-tracking.md#daily-budget). Une fois une limite épuisée, les lancements sont refusés jusqu'à ce que vous la releviez ou qu'elle se réinitialise.

## Pourquoi une exécution attend avant de démarrer

- **Aucun emplacement libre.** L'application ne fait tourner à la fois que le nombre de rails que votre ordinateur, le projet et le fournisseur d'IA permettent. L'exécution dit ce qu'elle attend (un emplacement d'exécution libre, le CPU, la mémoire ou le quota du fournisseur) et démarre toute seule.
- **Limite de revue.** Dans **Paramètres du projet ▸ Budget**, vous pouvez définir une **Limite de revue** : combien de livraisons peuvent vous attendre en même temps. Quand elle est atteinte, décidez d'une livraison avant d'en lancer une nouvelle.
- **Une vérification échouée.** **Tout lancer** vérifie l'espace disque libre et si vos moteurs et GitHub sont connectés. Corrigez la vérification échouée, puis **Vérifier à nouveau**.

## Limites d'usage {#usage-limits}

Les abonnements limitent ce que vous pouvez utiliser sur une période. Quand une exécution atteint cette limite, elle se met en pause au lieu d'échouer, et reprend toute seule à la réinitialisation. Vous pouvez aussi choisir :

- **Reprendre maintenant**.
- **Ne pas reprendre automatiquement**, pour la laisser en pause.
- **Continuer maintenant avec** un autre fournisseur, quand l'exécution le permet. Le travail déjà fait est conservé.

Dans une mission, choisissez de continuer à la réinitialisation de la limite ou tout de suite avec un autre fournisseur.

## Mettre en pause ou arrêter

Sur un rail en cours, **Mettre en pause** attend la fin de l'étape en cours, et **Reprendre** continue la même exécution. **Arrêter** y met fin ; vous pouvez encore la [continuer](2-the-job-detail-view.md) plus tard. Les exécutions qui ne peuvent pas se mettre en pause n'affichent que **Arrêter**.

## Travailler sur une branche d'intégration {#integration-branch}

La branche d'intégration est l'endroit où votre travail se rejoint, par exemple `staging`. Le nouveau travail part d'elle et **Intégrer en local** fusionne dedans. Définissez-la dans **Paramètres du projet ▸ Branche**. Laissée vide, c'est la branche par défaut du dépôt.

Chaque dépôt peut avoir la sienne : **Paramètres du projet ▸ Général**, puis **Modifier** sur le dépôt. Vous pouvez aussi y activer **Pousser après l'intégration locale**, qui pousse en plus la branche vers `origin` après chaque intégration locale. Il ne force jamais : si le push est rejeté, la livraison l'indique et votre travail reste sur cet ordinateur.
