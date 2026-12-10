# Mettre une spec en forme dans Explore

Explore est une conversation avec l'IA à côté d'un brouillon de la spec. Utilisez-le quand vous devez enquêter ou décider quelque chose avant de construire.

## Lancer la conversation

1. Cliquez sur **Nouvelle spec** et choisissez **Explore**.
2. Décrivez l'idée, même grossièrement. **Depuis un site web** ouvre une page web et vous permet d'en capturer une partie.
3. Appuyez sur **Continuer**.

Demandez à l'IA de regarder comment les choses fonctionnent aujourd'hui et de comparer des options. Répondez aux questions qui changent la conception.

## Choisir ce que l'IA voit {#context-scope}

Avant de continuer, ouvrez la ligne **Contexte :** et déplacez le curseur :

| Niveau | Ce que l'IA peut lire |
| --- | --- |
| **Minimal** | Seulement votre message. Le plus rapide et le moins cher |
| **Léger** | Aussi vos specs |
| **Standard** | Aussi les specs OpenSpec du projet |
| **Riche** | Aussi le code du projet |
| **Max** | Comme Riche, et ajoute un [Contract Layer](4-drafts-and-contract-layer.md) à l'enregistrement |
| **Desktop** | Comme Max, plus les serveurs MCP du projet et ceux que vous avez approuvés |

Chaque cran coûte plus cher ; la ligne affiche une estimation quand il y en a une. **Réglages fins** active ou désactive chaque option à la main. Certains moteurs ne les prennent pas toutes en charge.

## Modifier le brouillon

Le brouillon à droite change au fil de la conversation, et vous pouvez le modifier directement : titre, priorité, dépôts, labels, description, critères d'acceptation et **Hors périmètre**.

Relisez-le avant d'enregistrer. Pouvoir lire un dépôt ne signifie pas que la spec peut le modifier : seuls comptent les dépôts sélectionnés dans le brouillon.

## L'enregistrer

- **Créer la spec** l'ajoute au backlog, ou **Mettre à jour la spec** si vous en modifiiez une existante.
- **Vérifier** montre d'abord ce qui va changer.
- **Enregistrer comme brouillon** garde la conversation comme spec brouillon. Rouvrez-la plus tard avec **Continuer l'édition**.
- Réduire la fenêtre garde la conversation à portée de main sans enregistrer de spec.

Quand elle est prête, placez-la sur [un rail](../pipeline/1-rails-and-jobs.md).
