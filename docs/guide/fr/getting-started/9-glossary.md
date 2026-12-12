# Glossaire {#glossary}

Vous venez de Claude Code ou de Codex ? Specrails garde votre façon de travailler, une conversation avec un agent à propos de votre dépôt, et ajoute quelques mots autour. Chacun correspond à quelque chose que vous connaissez déjà.

| Specrails | Dans votre CLI | Ce que Specrails ajoute |
| --- | --- | --- |
| Mission | Votre chat | Gardée par projet, avec son historique, ses reçus et le travail qu'elle a lancé |
| Intent | Une session sur sa propre branche | Son propre worktree, puis une vérification et une pull request quand vous le remettez |
| Spec | Le prompt que vous colleriez | Écrite, avec des critères d'acceptation vérifiés |
| Rail | Un script qui mène une session pour vous | Construit et livre une spec, en parallèle avec d'autres rails |
| Loop | Les étapes de ce script | Des recettes réutilisables : planifier, construire, vérifier, relire |
| Tableau | Votre liste de tâches | Les specs et les rails côte à côte, avec le travail en cours |

## Mission {#mission}

Une mission est votre chat : une conversation avec un agent, rattachée à un projet, comme dans Claude Code ou Codex. L'agent lit votre dépôt et répond avec vos mots. Une mission garde tout son historique, vous pouvez donc y revenir, et elle montre au même endroit le travail qu'elle a lancé (exécutions, livraisons, processus).

## Intent {#intent}

Un Intent est une session Claude Code ou Codex dans son propre worktree, que Specrails peut vérifier et livrer. Vous construisez le changement ensemble dans le chat pendant que votre branche reste intacte. Quand le résultat vous convient, **Remettre** transforme ce qui a été construit en spec, le vérifie et prépare une pull request.

Avant toute spec, l'agent convient avec vous d'un *intent* : une courte carte avec le problème, le résultat attendu et la façon de savoir que cela a marché. Depuis cette carte, vous choisissez **Explorer** (une session Intent) ou **Déléguer** (l'agent écrit la spec et un rail la construit). Voir [le mode Intent](../missions/6-intent-mode.md).

## Spec {#spec}

Une spec est la consigne écrite d'un changement : un titre, le quoi et le pourquoi, et des critères d'acceptation. Pensez au prompt que vous colleriez dans une session, conservé, versionné et vérifiable. Les rails construisent les specs et vérifient le résultat avec leurs critères. Voir [les specs et le backlog](../specs/1-specs-and-the-backlog.md).

## Rail {#rail}

Un rail est un pipeline réutilisable qui construit et livre une spec. Il exécute un loop dans un worktree isolé et se termine par une pull request ou une fusion locale que vous décidez. Plusieurs rails avancent en parallèle, chacun sur sa propre copie du dépôt : vous pouvez laisser du travail tourner la nuit et le relire le matin, depuis l'application ou depuis votre téléphone. Voir [les rails et les jobs](../pipeline/1-rails-and-jobs.md).

## Loop {#loop}

Un loop est la recette qu'un rail suit, étape par étape : par exemple planifier, construire, vérifier et relire. C'est ce que vous taperiez sinon dans une session, un prompt après l'autre. Utilisez les loops intégrés ou créez les vôtres dans **Loops**. Voir [le Loop Builder](../pipeline/5-the-loop-builder.md).

## Tableau {#board}

Le Tableau montre vos specs et vos rails côte à côte, comme une liste de tâches qui fait aussi le travail. Mission sert à discuter ; le Tableau, à tout voir d'un coup. Passez de l'un à l'autre en haut de la barre latérale. Voir [Mission et Tableau](5-the-dashboard-tour.md).

## Ce qui apparaît, et quand {#interface-level}

Une nouvelle installation commence comme un chat : une mission avec votre dépôt, comme dans votre CLI. Le reste apparaît quand il devient utile :

- **Les specs et le Tableau** : dès qu'une spec existe (l'agent en écrit une, ou votre dépôt en contient déjà).
- **Les rails et les jobs** : dès qu'une spec est sur un rail ou que quelque chose a été exécuté.
- **Intent** : la première fois que l'agent vous en propose un, en général quand vous demandez un changement à construire isolément ou en parallèle.
- **Loops** : dès que vous créez un loop ou qu'un loop a été exécuté.

Ouvrir l'un d'eux une fois le garde visible. Pour tout voir tout de suite, choisissez **Tout afficher** en bas de la barre latérale, ou **Paramètres ▸ Apparence ▸ Interface ▸ Tout afficher**. Une installation déjà utilisée garde l'interface complète. Les clients MCP peuvent modifier le même réglage avec `specrails_settings` (section `interface`).

Les notes « Vous venez de Claude Code ou de Codex ? » s'affichent une fois chacune, la première fois que vous rencontrez une notion. **Réafficher les conseils**, dans les mêmes réglages, les fait revenir.
