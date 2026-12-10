# Specs et backlog partagé {#specs-backlog}

Une spec est l'accord sur un changement : ce qui doit se passer, où cela s'arrête et comment vous le vérifierez. Les specs de votre projet forment un seul backlog, partagé par les missions et le Tableau.

## Écrire une spec utile

Décrivez le problème, le comportement attendu, les critères d'acceptation et les limites. Donnez des exemples et dites ce qui se passe quand quelque chose tourne mal. Listez ce que la spec laisse **Hors périmètre**, pour que l'agent n'ajoute pas des idées voisines.

Chaque critère doit être quelque chose que vous pouvez voir ou tester.

## En créer une

Cliquez sur **Nouvelle spec**. La fenêtre s'ouvre dans **Intent** : décrivez le problème, et Specrails écrit l'[intent](../missions/6-intent-mode.md) et la spec que vous relirez. Les autres modes :

- [Quick](2-add-spec-quick-mode.md), pour une demande claire.
- [Explore](3-add-spec-explore-mode.md), pour la mettre au point en conversation.
- Raw, pour écrire la spec vous-même sans IA.

## Organiser le tableau

Une spec est en **Brouillon**, **À faire**, **En cours**, **En révision**, **Terminé** ou **Annulé**, et a une priorité de **Critique** à **Basse**. Choisissez un statut au-dessus du tableau pour ne voir que ces specs ; **Actives** montre tout ce qui bouge encore et **Tous** les montre toutes.

Cherchez avec `/`, réduisez la liste avec **Filtres** et enregistrez la disposition avec **Vues**.

Faites glisser une carte pour la déplacer vers un autre statut ou un autre rail. Au clavier, appuyez sur `M` sur une carte ciblée et choisissez où elle va.

Pour travailler sur plusieurs specs à la fois, sélectionnez-les avec `x`, Ctrl/Cmd+clic ou Shift+clic. Une barre permet de les déplacer, de leur mettre un label, de les prioriser, de les placer sur un rail, de les lancer ou de les supprimer. **Lancer la sélection** donne à chaque spec son propre rail libre.

## Triage : taille, risque et loop {#triage}

Specrails estime chaque spec nouvelle ou modifiée qui est en **Brouillon** ou **À faire**. L'étiquette sur la carte indique la taille (XS à XL), le loop recommandé et le degré de certitude. Survolez-la pour lire pourquoi, si le changement touche des API publiques, des données ou la sécurité, et quels fichiers il modifiera probablement. **Recalculer** refait l'estimation ; survolez une carte qui n'en a pas et cliquez sur **Triage**.

Un rail sans loop choisi démarre avec celui qui est recommandé. Vous pouvez toujours en choisir un autre.

## Itérer avec des addenda

Quand une spec a déjà du travail derrière elle et que vous voulez plus, utilisez **Ajouter un addendum** plutôt que de réécrire la description. C'est une courte note d'un seul type : demande de changement, retour de revue, clarification ou contrainte. Les addenda ouverts accompagnent le prochain lancement de la spec, et le dossier de revue indique si chacun a été appliqué.

## La chronologie de la spec {#spec-timeline}

Ouvrez une spec et choisissez **Chronologie** pour lire toute son histoire : modifications, addenda, missions, exécutions, pull requests et revues, chacune avec un lien vers l'endroit où cela s'est passé. Le coût apparaît à côté de ce qui l'a dépensé ; les montants estimés sont marqués « est. ».

**Exporter la passation** enregistre cette histoire en Markdown ou en HTML, ou copie une description de pull request. Tout ce qui ressemble à un secret est masqué d'abord.

## Supprimés récemment {#recently-deleted}

Supprimer, déplacer ou changer le label d'une spec se fait aussitôt, sans confirmation. Un message **Annuler** apparaît pendant quelques secondes, et **Cmd/Ctrl+Z** fait la même chose.

Une spec ou une mission supprimée reste dans **Paramètres du projet ▸ Supprimés récemment** pendant 30 jours. Vous pouvez l'y restaurer ou la supprimer définitivement.

## Plusieurs dépôts

Une spec qui modifie plusieurs dépôts reste une seule spec, avec ces dépôts sélectionnés. Sans sélection, elle utilise le dépôt principal. Voir [un projet, plusieurs dépôts](../getting-started/6-multiple-repositories.md).
