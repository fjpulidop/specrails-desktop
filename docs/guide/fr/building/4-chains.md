# Chaînes

Une chaîne est un ensemble de Specs enregistrées, dans un ordre donné, lancées d'un coup. Elles sont construites l'une après l'autre sur une seule branche et se terminent par une seule pull request, avec une section par Spec.

## Créer une chaîne

- **À partir d'un plan.** Dans une mission, l'agent peut présenter plusieurs Intents dans l'ordre. **Construire le plan** les accepte tous et commence par le premier, dans cette mission avec vous ; les autres suivent comme une chaîne. **Le laisser se construire seul** les construit tous sur un rail, et **Enregistrer seulement** laisse la chaîne prête à être lancée.
- **À la main.** Sur une Spec enregistrée, choisissez **Ajouter à une chaîne…**, puis choisissez une **Chaîne** ou une **Nouvelle chaîne** avec son nom.

Les chaînes s'affichent au-dessus des [rails](1-live-or-alone.md#rails-list), chacune sous forme de carte : ses Specs dans l'ordre, combien sont terminées et où elle en est (**Enregistrée**, **En cours**, **En attente de ses vérifications**, **Attend votre réponse**, **Une Spec s’est arrêtée**, **En pause** ou **Terminée**). Chaque Spec indique sa place, par exemple **2/3**, et celle qui attend indique **Attend #12**. Une Spec sur un rail montre dans sa ligne ce que montre la liste des rails (où en est son rail, la dernière ligne du superviseur, le temps et la dépense), et n'est pas listée une seconde fois en dessous.

Sur la carte, vous pouvez la **Renommer**, **Monter** ou **Descendre** une Spec, **Retirer de la chaîne** une Spec, ou **Dissoudre** la chaîne : ses Specs restent telles quelles, chacune de son côté.

## La lancer

**Construire le plan…** ouvre une seule feuille avec qui construit ses Specs et les règles de chaque Spec qui n'a pas encore démarré. **Qui construit ses Specs** part de l'agent de la mission qui a planifié la chaîne (son fournisseur, son modèle et son effort), ou de celui du projet pour une chaîne créée à la main ; modifiez-le comme pour une mission. Il n'y a pas de limite pour toute la chaîne : chaque Spec a la sienne. Ensuite :

- Chaque Spec est construite seule par un nouvel agent qui ne reçoit que cette Spec, dans sa propre conversation.
- La suivante démarre quand la précédente est livrée et que ses vérifications passent (ou qu'elle n'en a pas). Elle n'attend pas que vous fusionniez.
- Toutes partagent la même copie et la même branche, donc rien n'est réinstallé entre elles. Ce qu'une Spec a laissé sans commit est mis de côté sur une branche à part avant que la suivante ne démarre.
- Chaque Spec passe sa propre porte : ses preuves, une vérification de tout, et une revue de ce qu'elle a modifié.
- Un seul ordinateur construit toute la chaîne. Pour un projet d'un profil dans le cloud, vous [choisissez lequel](../cloud/3-ask-another-computer.md#where).

Une chaîne garde son ordre. Démarrer directement sa première Spec, en direct ou sur un rail, lance aussi la chaîne : les Specs suivantes suivent sur la même branche. Une Spec plus loin dans la chaîne indique après laquelle elle vient au lieu de proposer de démarrer, et une fois la chaîne en marche, c'est elle qui démarre chaque Spec.

## Quand quelque chose bloque

- **Une Spec s'arrête** : celles qui la suivent attendent ; une chaîne n'en saute jamais une. Reprenez-la ou relancez-la ; une fois qu'elle est livrée, la chaîne continue d'elle-même. Abandonnez-la et son travail est mis de côté sur sa propre branche ; la chaîne reprend là où elle en était.
- **Attend votre réponse** : la Spec suivante est encore un Intent, parce que vous avez dit oui au plan avant de répondre à ce qu'elle demande. Répondez sur sa carte et la chaîne continue.
- **Une Spec attend** quelque chose qui revient, comme la connexion : la chaîne indique **En pause** et [pourquoi](1-live-or-alone.md#waits), puis continue avec elle d'elle-même.
- **Mettre en pause** empêche de nouvelles Specs de démarrer. Celle qui est déjà au travail continue. **Relancer** fait repartir la chaîne.
- Écrire dans la conversation de la Spec en construction la fait passer en direct, comme toujours ; la chaîne l'attend.

## La fusionner

La mission où le plan a été défini dit où il en est, et quand il est terminé : au-dessus de la zone de message, avec ce qu'il reste à fusionner. Il apparaît aussi dans [À traiter](../getting-started/7-the-inbox.md), une fois.

Une fois toutes ses Specs terminées, la carte propose **Fusionner** pour la pull request qu'elles partagent, ou pour leur branche si le dépôt n'a pas de dépôt distant, tout comme le panneau de chacune de ses Specs : voir [la fusion](3-verification-review-and-delivery.md#merging). D'ici là, une Spec livrée de la chaîne indique qu'elle est fusionnée avec sa chaîne. Une fois la fusion faite, toutes ses Specs se ferment.

Si la pull request de la chaîne est fermée sans être fusionnée, la chaîne s'arrête (**Arrêtée · Pull request fermée**) : **Relancer la chaîne** reconstruit ses Specs, dans l'ordre, dans une nouvelle pull request, et **Abandonner la chaîne** l'abandonne et la place dans **Archivés**.
