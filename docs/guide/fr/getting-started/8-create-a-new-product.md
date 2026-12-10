# Créer un nouveau produit

Quand vous avez une idée mais pas encore de code, le Constructeur de projets la transforme en plan, en nouveau dépôt et en premier lot de specs prêtes à construire.

## Décrire l'idée

1. Choisissez **Ajouter un projet** dans la barre latérale, puis **Nouveau projet**.
2. Choisissez l'IA et écrivez une ou deux phrases sur votre application. Si vous préférez ne pas décider, choisissez **Surprenez-moi** : le Constructeur propose tout et vous approuvez ou modifiez.
3. Répondez aux courtes questions du Constructeur.

À ce stade, le Constructeur ne fait que discuter et planifier. Il fonctionne avec les IA capables de tourner en lecture seule : certaines peuvent donc ne pas être disponibles.

Vous pouvez partir à tout moment. Votre plan est enregistré : à la prochaine ouverture du Constructeur, retrouvez-le sous **Reprendre où vous en étiez**.

## Approuver le blueprint

Le panneau **Blueprint** se remplit au fil de la discussion : le produit, son flux principal, la plateforme, la stack, les jalons et les hypothèses. Dans Mission, il remplace le panneau latéral ; si vous ne le voyez pas, affichez la barre latérale droite avec le bouton de la barre de titre ou **Option+Cmd+B** (**Ctrl+Alt+B**).

Quand tout est décidé, choisissez **Approuver et générer les specs**, ou écrivez ce que vous voulez changer. Le Constructeur rédige 5 à 10 specs pour le premier jalon et vérifie leur qualité. Cliquez sur une spec dans le panneau pour la lire en entier.

**Prêt à créer les specs ?** indique ce qui manque. Si la vérification trouve des problèmes, choisissez **Demander au Constructeur de corriger**.

## Créer le projet

Choisissez **Créer les specs**. Tant que vous n'avez pas confirmé le formulaire suivant, rien n'est écrit sur le disque :

- **Nom du projet** et **Emplacement** : un nouveau dossier, ou un dossier vide.
- **Fournisseurs d'IA** : ceux que le projet peut utiliser.
- **Créer un dépôt GitHub privé** : facultatif. Il apparaît quand la CLI GitHub est installée, et vous devez y être connecté.

**Créer le projet** crée le dossier et son dépôt Git, ajoute le projet à Specrails et place les specs dans son backlog avec le label **M1**.

## Lancer le premier jalon

Choisissez **Lancer le Jalon 1**, ou **Ouvrir le projet** pour regarder d'abord. Pour le lancer plus tard, ouvrez **Blueprint** dans la barre latérale droite du projet, où vous pouvez aussi choisir l'IA qui l'exécute.

Les specs s'exécutent une par une, chacune sur son propre rail, dans l'ordre de leurs dépendances. **Quand une spec est entièrement construite, Specrails la fusionne lui-même dans votre branche d'intégration locale**, afin que la suivante s'appuie dessus. **Continuer automatiquement** décide de la suite :

- **Activé** : la spec suivante démarre toute seule.
- **Désactivé** : Specrails s'arrête après chacune et attend **Lancer le rail suivant**.

Un jalon se met en pause si une spec échoue ou ne peut pas être fusionnée. Il apparaît alors dans [À traiter](7-search-inbox-and-live-board.md#inbox) avec **Reprendre**. **Annuler la chaîne** arrête le lancement de nouvelles specs ; ce qui tourne déjà continue.

Pour relire chaque changement avant sa fusion, lancez plutôt les specs vous-même depuis le Tableau. Voir [rails et jobs](../pipeline/1-rails-and-jobs.md).

## Planifier les jalons suivants

**Blueprint** montre l'avancement de chaque jalon. Pour le prochain jalon planifié, choisissez **Générer M2**. Le Constructeur lit le code que vous avez maintenant et propose ses specs. Ajustez-les en discutant, puis ajoutez-les au backlog avec le bouton **Valider … specs comme M2**.

Cela ne fonctionne que pour les projets créés avec le Constructeur. Pour du code que vous avez déjà, [ajoutez un projet existant](4-adding-your-first-project.md).
