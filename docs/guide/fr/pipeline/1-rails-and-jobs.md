# Rails et jobs

Vous avez des specs sur le tableau. C'est ici qu'ils se transforment en code. Un **rail** est la voie qui conduit un spec à travers tout le pipeline — Architect → Developer → Reviewer → Ship — en exécutant de vrais agents IA pour votre projet. Cette page couvre le lancement d'un rail, l'exécution en parallèle et le suivi du travail en direct.

## Ce qu'est un rail

Imaginez votre écran divisé en deux :

```
SpecsBoard (gauche)         Rails (droite)
─────────────────            ─────────────────
#1 Login flow      ─┐
#2 Webhook retry    │  glisser sur
#3 Cost limits      │ ────────────►   Rail 1   ▶ Play
#4 Audit log        │
                    └────────────►   Rail 2   ▶ Play
```

Un rail est une **voie d'exécution**. Vous glissez une carte de spec depuis le SpecsBoard sur un rail, puis vous appuyez sur **▶ Play**. Pour les dépôts git, le rail lance le pipeline dans un worktree git isolé afin que l'IA puisse modifier des fichiers et lancer des tests sans toucher à votre arbre de travail actif. Si le projet n'est pas encore un dépôt git, Specrails dégrade clairement vers une exécution dans le dossier partagé et vous indique qu'aucune branche ni carte de PR n'apparaîtra.

Vous pouvez avoir plusieurs rails pour organiser le travail en voies nommées (une pour la fonctionnalité sur laquelle vous êtes concentré, une autre en attente derrière). Les rails sont **dynamiques** : le bouton **+ Ajouter** de l'en-tête Rails crée une nouvelle voie (jusqu'à 12 par projet) et les voies vides et inactives peuvent être supprimées. Chaque rail est adossé au serveur, donc votre ensemble de voies survit aux rechargements et reste visible pour le companion mobile et l'agent intégré — l'agent peut même créer un rail lui-même quand toutes les voies sont occupées.

## Lancer un rail sur un spec

1. **Glissez une carte de spec** depuis le SpecsBoard sur un rail. L'ID du spec apparaît dans la liste de specs du rail. (Vous préférez ne pas glisser ? Utilisez le popover **Move to rail** sur la carte de spec — il affiche un point de statut par rail pour que vous ne déposiez pas de travail sur une voie occupée.)
2. **Choisissez un Loop** dans l'en-tête du rail. Un rail exécute un **Loop** — c'est le travail qu'il effectue. Par défaut, c'est le Loop intégré `Implement` ; vous pouvez aussi choisir un loop personnalisé — un loop que vous avez construit vous-même ou ajouté depuis la galerie de loops (par exemple `Freestyle` ou `SDD Quick (OpenSpec)`). Voir [Le Loop Builder](the-loop-builder).
3. **Appuyez sur ▶ Play.**

Voilà. Le rail démarre un processus AI CLI dans le bon contexte d'exécution et lance le pipeline.

### Ce que contient l'en-tête d'un rail

| Contrôle | Ce qu'il fait |
|---------|--------------|
| **Pastille de statut** | `idle`, `running`, ou `failed`. Il n'y a pas de « completed » séparé — un rail revient à `idle` quand son job se termine proprement. |
| **Liste de specs** | Les IDs assignés à ce rail. Glissez-en d'autres, retirez-les pour les détacher. |
| **Sélecteur de Loop** | Le Loop que ce rail exécute — l'intégré `Implement` ou un loop personnalisé. Voir le tableau ci-dessous. Persisté par rail. |
| **▶ Play / ■ Stop** | Démarrer ou annuler. |

### Ce qu'un rail exécute : les Loops {#rail-loops}

Un rail exécute un **Loop** — la recette du travail. Un loop est **intégré** et couvre le cas courant ; tous les autres sont des loops personnalisés que vous ajoutez depuis la galerie ou construisez vous-même :

| Loop intégré | Commande | Ce qu'il fait |
|------|---------|--------------|
| **Implement** | `/specrails:implement` | Un seul job couvrant tous les specs du rail. Exécute tout le pipeline Architect → Developer → Reviewer → Ship. Le choix par défaut au quotidien. |

**Freestyle** et **SDD Quick (OpenSpec)** ne sont plus intégrés. Ce sont de simples modèles de la galerie de loops : ajoutez-en un depuis **Loops → Modèles**, publiez votre copie et choisissez-la sur un rail comme n'importe quel loop personnalisé. L'application ne les propose jamais d'elle-même, et un rail qui était réglé sur l'un d'eux revient à `Implement`. Freestyle nécessite un fournisseur compatible Freestyle (Claude, Codex, Gemini, Kimi ou un moteur local).

Pour exécuter plusieurs specs, placez les specs liées (jusqu'à 3) sur un même rail — `Implement` les exécute en un seul job commun — ou répartissez les specs indépendantes sur plusieurs rails : chaque rail adossé à git s'exécute en parallèle dans son propre worktree isolé.

Les loops intégrés sont aussi modifiables : éditez-en un dans le Loop Builder et publiez-le, et chaque rail qui le choisit exécute votre version (utilisez **Restaurer l'original** pour revenir en arrière).

Au-delà des intégrés, vous pouvez **construire vos propres loops** — répéter un cycle verify → fix → verify jusqu'à ce qu'un objectif soit atteint, enchaîner des commandes shell entre les étapes IA, et plus encore. Ces loops personnalisés apparaissent dans le même sélecteur de Loop. C'est la prochaine grande idée : [Le Loop Builder](the-loop-builder).

## La file d'attente des jobs

Chaque fois que vous appuyez sur Play, l'exécution du rail devient un **job**. La règle la plus importante à intégrer :

> **Les rails s'exécutent en parallèle.** Chaque lancement adossé à git isole son travail dans un worktree git par spec, donc plusieurs rails peuvent tourner en même temps dans le même projet sans se marcher dessus. Le nouveau travail se termine sur une carte de décision **En relecture**, où vous pouvez créer une draft PR ou l'abandonner ; le travail de suivi pour une spec qui possède déjà une PR ouverte continue la branche de cette PR au lieu de repartir de la branche d'intégration.

Vous voulez tout lancer d'un coup ? Le bouton **Tout lancer** de l'en-tête Rails démarre toutes les voies prêtes en une fois, après une seule confirmation qui cadre le coût total (N rails × dépense IA). Les rails vides, déjà en cours ou en attente d'une décision de PR sont ignorés et signalés dans un toast récapitulatif compact. L'agent intégré a le même pouvoir via `specrails_rails(launch_all)` — et il créera un nouveau rail quand aucune voie libre n'existe.

Tant que la boîte de dialogue **Launch all** est ouverte, Specrails prépare déjà jusqu’à trois worktrees en arrière-plan, pour que les rails démarrent plus vite une fois que vous confirmez ; un lancement sans rien de préparé remplit son worktree pendant le fetch. Votre hook Git `post-checkout` s’exécute toujours une fois par nouveau worktree. Fermer la boîte sans lancer abandonne ce qui avait été préparé.

Les projets sans git n'ont ni isolation par worktree ni continuation de PR. Ils peuvent tout de même s'exécuter, mais le rail écrit directement dans le dossier partagé du projet et le résultat s'accepte ou se rétablit manuellement depuis le tableau des specs.

Il n'y a pas de réglage de concurrence global à ajuster. Le seul frein automatique est basé sur le budget : si vous avez défini un budget quotidien (par projet ou pour toute l'app), la file s'auto-suspend dès que la dépense du jour atteint le plafond.

## Suivre l'exécution

Retrouvez chaque job sous **Jobs** dans la barre latérale droite du projet — une liste de cartes, la plus récente en premier. Chaque carte affiche un badge de statut, le badge de profil, un badge de priorité, la durée, le coût et la commande lancée. Au-dessus de la liste :

- **Pastilles de filtre par statut** — n'affichent que les jobs dans un statut donné.
- **Filtre par plage de dates** — restreint à une fenêtre temporelle.
- **Compare** — choisissez deux jobs et affichez-les côte à côte.

Cliquez sur n'importe quelle carte pour ouvrir la **vue détaillée du job**, où se trouvent le log en streaming en direct et les métriques en direct — et où, sur les jobs Claude, un composeur de chat vous permet de **poser des questions à l'agent en cours ou de le réorienter en pleine exécution** sans rien arrêter. C'est la page suivante : [La vue détaillée du job](the-job-detail-view).

## Annuler un job

Cliquez sur **■ Stop** dans l'en-tête du rail. L'app envoie `SIGTERM` au sous-processus, attend **5 secondes** une sortie propre, puis le `SIGKILL`. Rien ne reste à moitié démarré.

## Tout arrêter

Si quelque chose semble anormal :

- **Un seul rail** — cliquez sur **■ Stop** dans son en-tête.
- **Auto-suspension sur budget** — définissez un budget quotidien et la file se suspend d'elle-même quand la dépense du jour atteint le plafond.
- **Tout** — quittez l'application desktop, ou lancez `specrails-desktop stop`.

## Intégrer en local avec des modifications non commitées

**Intégrer en local** fusionne une livraison approuvée dans votre branche d'intégration (par exemple `main`) sur cet ordinateur, sans PR. Pas besoin d'un checkout propre :

- Les modifications non commitées qui ne touchent pas les fichiers livrés restent en place.
- Si vos modifications touchent les mêmes fichiers, Specrails les met de côté dans un git stash nommé `specrails: before integrating #N (…)`, intègre, puis les réapplique. La notification indique que vos modifications ont été mises de côté, #N intégré, puis restaurées.
- Si la réapplication entre en conflit avec le code intégré, Specrails laisse la branche exactement telle qu'intégrée et **conserve le stash** : rien n'est perdu. La carte affiche *Vos modifications locales sont enregistrées dans un stash* avec les fichiers en conflit, **Restaurer mes modifications** (nouvel essai, par exemple après avoir modifié le code) et le nom du stash à copier. Specrails les restaure ensuite lui-même sur une nouvelle branche `specrails/restore-local-<id>` dans un worktree séparé : si elles s'y appliquent sans conflit, il les commite ; sinon un résolveur de conflits IA travaille uniquement dans ce worktree, en gardant votre intention et le code intégré, et Specrails commite le résultat. La carte liste les fichiers restaurés ; **Les ramener sur <branche>** les place sur votre branche (le stash n'est supprimé qu'à ce moment) et **Supprimer la branche restaurée** retire la branche et conserve le stash. Une mission est seulement informée ; elle n'a jamais rien à exécuter. Les skills et commandes OpenSpec générées par Specrails (par exemple `.claude/skills/openspec-*/SKILL.md`) ne comptent pas comme vos modifications : en cas de conflit, elles gardent la version intégrée.
- Les fichiers ignorés ne sont jamais mis dans le stash : si l'un d'eux entre en collision avec la livraison, Specrails vous demande de le déplacer d'abord.
- Si l'application s'arrête entre la mise de côté et la restauration, elle restaure vos modifications à la prochaine ouverture du projet (uniquement si la même branche est extraite).

## Travailler avec une branche d’intégration {#integration-branch}

Chaque dépôt peut avoir une branche d’intégration, par exemple `staging` (**Paramètres du projet → Général → Dépôts et dossiers**). Les nouveaux rails et missions en partent, et **Intégrer en local** fusionne dedans.

- **Le nouveau travail part de la version la plus récente.** Specrails fait d’abord un `fetch` de `origin`. Si votre branche locale contient des commits intégrés que `origin` n’a pas encore, le nouveau travail part de votre branche locale : il inclut ce que vous avez intégré sans l’avoir poussé. Si chaque côté a des commits que l’autre n’a pas, il part de votre branche locale et consigne un avertissement : faites un `pull` pour inclure les autres.
- **Pousser après l’intégration locale** (dans les paramètres du dépôt) fait aussi pousser la branche d’intégration vers `origin` par **Intégrer en local**, pour que les autres personnes et les autres ordinateurs en partent aussi. Le push n’est jamais forcé : si `origin` a avancé, l’intégration reste sur cet ordinateur, et la notification et la carte indiquent l’échec du push avec la commande pour le terminer. Désactivé par défaut. Depuis un agent : `specrails_projects` `repository_update` avec `options.pushAfterLocalMerge`.
- **Se remettre à jour après une release.** Avec cette option, **Intégrer en local** avance d’abord votre branche d’intégration locale quand `origin` a avancé et que votre branche est seulement en retard (par exemple après qu’une release a ramené `main` dans `staging`) : l’intégration en part et le push passe. Jamais de fusion ni de force : une branche avec ses propres commits non poussés, ou des modifications non commitées que l’avance écraserait, restent telles quelles et le push le signale.

## Prévision de durée et de coût {#launch-forecast}

Avant d’appuyer sur Lancer, un rail peut afficher la durée habituelle des exécutions de ce type et, quand c’est pertinent, leur coût habituel, par exemple *En général 6–9 min · 2–4 $ pour ce type d’exécution*.

La fourchette correspond à la moitié centrale de votre propre historique : du 25e au 75e centile des exécutions terminées de ce projet avec le même loop ou la même commande et le même moteur. Il faut au moins 5 exécutions comparables. D’ici là, la ligne indique *Pas encore assez d’historique* plutôt que de deviner. Seuls les coûts communiqués par le fournisseur sont utilisés ; les coûts estimés sont exclus. C’est une estimation, jamais une facture.

Le montant en dollars n’apparaît que lorsque le moteur est connu pour facturer à l’usage (par exemple une clé d’API). Avec un abonnement, ou tant que le mode de facturation n’est pas connu, seule la durée s’affiche. Quand le rail contient plusieurs specs, la fourchette vaut pour une spec et l’indique par *(par spec)*. Si la dépense du jour plus le haut de la fourchette pouvait atteindre votre budget quotidien, la ligne ajoute *Peut se mettre en pause au budget* avec un lien vers les réglages du budget. Si le budget du jour est déjà épuisé, Lancer demande d’abord une confirmation, car l’exécution se mettrait en pause jusqu’à la réinitialisation.


## Limites d'utilisation {#usage-limits}

Les abonnements plafonnent ce que vous pouvez utiliser sur une fenêtre de 5 heures et une fenêtre hebdomadaire. L'app lit cette limite auprès du fournisseur pendant que vos exécutions travaillent : elle connaît donc l'heure exacte de réinitialisation d'une fenêtre au lieu de la deviner d'après le texte du fournisseur.

- **Barre d'état.** L'indicateur d'utilisation affiche le fournisseur le plus proche de sa limite ; il passe à l'orange à 80 % d'une fenêtre et au rouge à 90 %, en nommant le fournisseur. Réglages ▸ Utilisation des abonnements affiche les mêmes chiffres. Quand le fournisseur refuse les requêtes, il affiche *limite · réinit. 15:00*, et une notification le signale une fois (catégorie **Limites de dépense** dans Réglages ▸ Notifications).
- **Vérifications avant lancement.** **Tout lancer** vérifie en une ou deux secondes : l'espace disque libre là où vivent les worktrees (refus sous 1 Go, avertissement sous 5 Go), si chaque moteur et GitHub sont connectés, et le quota restant. Lancer N rails dans une fenêtre à 80 % ou plus, ou dans une fenêtre refusée, affiche un avertissement avec l'heure de réinitialisation. Une vérification en échec bloque le lancement jusqu'à ce que vous la corrigiez.
- **En pause à la limite.** Quand une exécution atteint la limite, elle se met en pause au lieu d'échouer. Elle reprend seule à la réinitialisation et relance l'étape refusée par le fournisseur. Désactivez-le pour une exécution avec **Ne pas reprendre automatiquement**, reprenez-la tout de suite avec **Reprendre maintenant** ou, pour une boucle dont l'app exécute les étapes, **Continuer maintenant avec** un autre fournisseur ; le nouveau fournisseur reçoit ce qui a été fait comme contexte, jamais comme instructions. La pause survit à un redémarrage. Une exécution ne démarre jamais pendant que l'ordinateur dort : elle attend qu'il soit réveillé depuis deux minutes.
- **Missions.** Un tour de mission qui atteint la limite laisse une carte avec l'heure de réinitialisation. Il ne continue jamais seul : choisissez **Continuer à 15:00** ou **Continuer maintenant avec** un autre fournisseur.

Après trois refus d'affilée, l'exécution s'arrête avec le message du fournisseur, comme avant.

## Où aller ensuite

- [Le Loop Builder](the-loop-builder) — ce qu'un rail exécute, et comment construire vos propres loops.
- [La vue détaillée du job](the-job-detail-view) — phases, métriques en direct, cartes de ticket.
