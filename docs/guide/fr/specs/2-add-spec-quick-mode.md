# Créer une spec avec Quick ou Raw

Quick transforme une demande claire en spec que vous pouvez relire. Raw enregistre exactement ce que vous écrivez, sans IA. Si vous connaissez le problème mais pas la solution, utilisez [Intent](../missions/6-intent-mode.md), le mode dans lequel **Nouvelle spec** s'ouvre.

## Quick : laisser l'IA l'écrire

1. Cliquez sur **Nouvelle spec** et choisissez **Quick**.
2. Dites qui a besoin du changement, ce qui doit se passer et comment vous le vérifierez. Joignez des maquettes ou des documents, ou utilisez **Depuis un site web** pour capturer une partie d'une page web.
3. Dans un projet à plusieurs dépôts, choisissez ceux qu'il modifie.
4. Appuyez sur **Générer la spec**. Un message indique la durée ; **Voir** ouvre la spec quand elle est prête.

La ligne **Contexte :** indique quelle part de votre projet l'IA lit avant d'écrire. Ouvrez-la pour déplacer le [curseur de contexte](3-add-spec-explore-mode.md#context-scope) : plus de contexte prend plus de temps et coûte plus cher, mais la spec s'accorde mieux à votre code.

À l'intérieur, **Réglages fins** contient **Enrichir avec le Contract Layer**, qui ajoute les noms, les données et les fichiers exacts que le changement doit utiliser. Voir [le Contract Layer](4-drafts-and-contract-layer.md).

Lisez le résultat avant de le lancer. Corrigez tout ce que l'IA a supposé.

## Raw : l'écrire vous-même

Choisissez **Raw**, écrivez ou collez la spec, définissez le titre, la priorité et les labels, puis appuyez sur **Créer**. Aucune IA ne s'exécute. Vous pouvez ajouter un intent plus tard depuis la spec.

## Enregistrer ne lance rien

La spec va dans le backlog. Pour la construire, placez-la sur [un rail](../pipeline/1-rails-and-jobs.md). S'il reste des décisions à prendre, continuez dans [Explore](3-add-spec-explore-mode.md).
