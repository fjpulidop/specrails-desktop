# Ajouter des agents personnalisés

Un agent personnalisé est un rôle que vous écrivez vous-même, par exemple un rôle qui relit les changements de sécurité ou de base de données. Ajoutez-en un quand vous demandez sans cesse le même travail spécialisé.

## En créer un

Ouvrez la [page Agents](1-meet-the-agents.md), puis **Catalogue**. Choisissez comment commencer :

- **Modèle** : une bibliothèque d'agents prêts à l'emploi pour l'ingénierie, les tests, la sécurité, le produit et plus encore. Choisissez **Ouvrir dans le Studio →** pour en adapter un.
- **Générer** : décrivez l'agent et Claude en rédige un brouillon.
- **Vierge** : écrivez-le de zéro.

Son nom doit commencer par `custom-`. Relisez le texte et enregistrez. Plus tard, **AI Edit** vous aide à l'améliorer.

Les trois rôles intégrés figurent aussi dans le catalogue, en lecture seule. **Dupliquer** l'un d'eux pour partir de lui.

## En écrire un bon

Donnez-lui une seule mission, bien délimitée. Dites ce qu'il doit examiner, ce qu'il doit faire et ce qu'il doit répondre. Par exemple : « Compare un changement d'API avec le code qui l'appelle et liste toutes les incompatibilités. »

## L'utiliser

Ajoutez l'agent à un [profil](2-profiles-and-the-balanced-default.md), avec une règle de routage qui indique les tâches qu'il reçoit. Le travail sans règle correspondante va au développeur. Si aucune règle ne désigne votre agent, Specrails vous prévient à l'enregistrement.

Les agents personnalisés appartiennent au projet et sont conservés avec les données propres de Specrails, pas dans votre dépôt. Incluez-les dans votre [sauvegarde](../settings/4-where-your-data-lives.md).
