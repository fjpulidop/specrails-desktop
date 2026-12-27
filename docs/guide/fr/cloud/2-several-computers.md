# Travailler depuis plusieurs ordinateurs {#several-computers}

Les ordinateurs que vous laissez entrer ont les mêmes projets dans un profil. Ce que vous faites sur l'un se voit sur les autres en quelques secondes, tant que Specrails y est ouvert, et ce que vous avez commencé sur l'un peut continuer sur un autre.

## Ouvrir les projets sur cet ordinateur {#open-projects}

Choisissez le profil dans la barre de titre. Dans la barre latérale, un projet qui n'est pas encore sur cet ordinateur propose **Ouvrir ici…**. Dites comment :

- **Le cloner** : Specrails clone son dépôt depuis GitHub, avec les identifiants Git de cet ordinateur.
- **Utiliser un dossier** : vous avez déjà une copie du même dépôt.
- **Utiliser un projet** : il est déjà dans Specrails sur cet ordinateur. Ses Specs et ses missions rejoignent celles du cloud.

**Tout ouvrir ici…** ouvre le profil entier : Specrails utilise ce que cet ordinateur a déjà, clone le reste, un projet après l'autre, et vous laisse ce qu'il ne peut pas faire, comme un dépôt qui n'est pas sur GitHub. Cela continue même si vous fermez la fenêtre.

Choisissez ensuite **Ce qui manque sur cet ordinateur**, dans le menu du profil, dans **Paramètres ▸ Profils**. Vous y trouvez les programmes, les connexions, les variables d'environnement et les dépôts dont ces projets ont besoin.

## Voir ce que font les autres

- **Une Spec ou une chaîne** indique quel ordinateur la construit. Une Spec dit aussi à quelle étape elle en est.
- **Une mission** indique quel ordinateur l'a, et depuis combien de temps son agent travaille. Vous pouvez la lire ici à mesure qu'elle avance : ce que dit l'agent arrive environ une fois par minute.
- **Ce qui vous attend là-bas** se voit dans sa Spec ou dans sa mission. Vous y répondez sur cet ordinateur-là, ou depuis celui-ci si l'autre [accepte ses demandes](3-ask-another-computer.md).

## Continuer ici {#continue-here}

Un seul ordinateur à la fois construit une Spec ou écrit dans une mission. Pour la poursuivre sur celui-ci, ouvrez-la et choisissez **Continuer ici**. L'autre ordinateur s'arrête dès qu'il l'apprend.

Pour choisir vous-même l’ordinateur, ouvrez le menu qui porte son nom dans la zone où vous écrivez. Dans une nouvelle mission, il indique où elle commence ; dans une mission ouverte, choisir un autre ordinateur l’y transfère. L’autre ordinateur doit être allumé et [accepter les demandes](3-ask-another-computer.md) de celui-ci. Sur le téléphone, le même menu est à gauche du projet et, dans une mission ouverte, il apparaît en touchant son titre. Les fichiers joints sur cet ordinateur n’accompagnent pas une mission qui commence sur un autre.

- **Une Spec** en construction attend ici, arrêtée, que vous la démarriez. Elle repart de ce qui était déjà livré ou, si rien ne l'était, de la branche du projet. Le travail non livré reste sur l'autre ordinateur.
- **Une Spec d'une chaîne** vient avec toute la chaîne, qui attend que vous la relanciez.
- **Une mission** continue à partir de ses messages. L'agent d'ici sait ce qui s'est dit, pas ce que l'autre retenait en plus, et les modifications qui n'ont pas été poussées vers le dépôt restent là-bas.
- **Une mission qui construit une Spec** vient avec cette Spec. Specrails vous le dit avant que vous ne disiez oui.

## Trancher entre deux modifications {#conflicts}

Specrails réunit ce que chaque ordinateur a modifié. Il ne vous pose la question que si la même chose a changé sur deux d'entre eux : le menu indique **Demande votre attention**, et **Paramètres ▸ Profils** montre les deux. Choisissez **Garder celui-ci** ou **Utiliser l’autre**. Si l'un des deux peut seulement être lu, copiez ce qu'il vous faut et choisissez **Le fermer**.

Si deux ordinateurs ont donné le même numéro à deux Specs, l'une d'elles en reçoit un nouveau et vous en êtes averti.

## Sans connexion {#offline}

Si cet ordinateur ne peut pas joindre le cloud, vous continuez à travailler. Ce que vous modifiez attend ici et part quand la connexion revient, et une construction déjà commencée continue.

Il vous faut en revanche une connexion pour démarrer une construction, pour livrer, pour fusionner et pour continuer ici ce qui est sur un autre ordinateur.

## Ce qu'ils dépensent {#spending}

Quand un autre ordinateur a dépensé quelque chose, **Statistiques** additionne tout et indique, sous le total, combien chacun a dépensé. En haut, choisissez **Tous les ordinateurs** ou **Cet ordinateur**. Les autres partagent ce qu'ils ont dépensé par jour, pas chaque appel : **Top Specs** et **Toutes les invocations** ne montrent donc que ce qu'a fait cet ordinateur.

Les limites de dépense comptent séparément sur chaque ordinateur. Avec une limite quotidienne de 10 dollars, deux ordinateurs peuvent en dépenser 20 à eux deux. Une Spec que vous continuez sur un autre y retrouve sa limite entière.

## À garder à l'esprit

- **Un ordinateur éteint garde ce qu'il faisait**, et reprend à son retour. S'il ne doit pas revenir, [retirez-le](5-keys-and-account.md#remove) : la liste [À traiter](../getting-started/7-the-inbox.md) des autres indique alors **Plus personne ne la construit**, et vous pouvez prendre la suite.
- **Mettez Specrails à jour sur tous.** Sur un ordinateur qui a une version plus ancienne, un profil écrit par une plus récente est en lecture seule.
- **Les commandes attendent votre oui.** Une vérification ou une preuve écrite sur un autre ordinateur ne s'exécute pas sur celui-ci tant que vous ne l'avez pas acceptée, dans **Paramètres du projet ▸ Commandes de vérification** ou en lançant la Spec.
- **Ce que vous supprimez l'est partout.** Une Spec ou une mission supprimée va dans **Supprimés récemment** sur chaque ordinateur.
