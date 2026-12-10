# Garder une mission dans sa propre fenêtre

Les fenêtres de mission séparées sont une fonctionnalité native de l’application de bureau. Elles vous permettent de garder une conversation visible à côté de l’application que vous testez sans démarrer un autre agent.

## Déplacer la mission

Choisissez **Ouvrir dans une fenêtre séparée** dans l’en-tête de la mission, ou **Ouvrir dans une nouvelle fenêtre** depuis la flèche à côté de **Nouvelle mission**. Specrails transfère le brouillon, les références, les pièces jointes et l’état de l’espace de travail vers la nouvelle fenêtre. Une seule fenêtre à la fois possède la conversation modifiable ; la vue d’origine propose un moyen de lui donner le focus.

Terminez l’envoi, le téléversement, la modification de message ou la capture en cours avant de déplacer la mission. Le transfert attend que la destination ait restauré la vue avant de confirmer la prise en charge. S’il échoue alors que la source est toujours active, conservez le brouillon de la source et réessayez depuis l’erreur affichée.

## La ramener

Choisissez **Revenir à la fenêtre principale** ou fermez la fenêtre de la mission. La fenêtre principale restaure la conversation avant que la fenêtre enfant se ferme. L’agent continue dans le même backend pendant tout le transfert.

Fermer la fenêtre principale la masque dans la zone de notification ; quitter l’application est une opération d’arrêt distincte. Specrails hébergé dans un navigateur ne propose pas de fenêtres de mission natives. Un plantage complet du système d’exploitation n’est pas la même chose qu’un transfert de fenêtre échoué : seul l’état déjà persisté ou sauvegardé par point de contrôle peut être récupéré.
