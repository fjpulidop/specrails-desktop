# Programmées

Laissez vos Specs prêtes et elles démarrent seules à l'heure que vous choisissez, sur cet ordinateur, même en votre absence. Le matin, vous voyez ce qui a été livré et ce qui vous attend.

**Programmées** se trouve dans la barre latérale, sous **Espace de travail**. La ligne indique quand démarrent les prochaines Specs et affiche un point quand l'une d'elles a besoin de vous. Vous l'avez aussi dans Companion, sur votre téléphone.

## Les programmer {#schedule}

Choisissez **Programmer**, ou sélectionnez plusieurs Specs sur le Tableau et choisissez **Programmer…**. La boîte de dialogue vous demande :

- **Où** : cet ordinateur ou [un autre des vôtres](#another-computer), si vous en avez un dans Specrails Cloud.
- **Quelles Specs** : celles qui peuvent déjà être lancées et n'ont pas encore d'heure. **Voir pourquoi** vous dit ce qui manque aux autres. Une Spec d'une [chaîne](4-chains.md) amène le reste de sa chaîne, dans l'ordre.
- **Quand** : ce soir, demain ou un autre jour, et l'heure.
- **Rien ne démarre après** : l'heure limite. Une Spec en cours se termine. Pour une nuit, c'est 7:00, sauf si vous la modifiez.
- **Laisser libre sur mon forfait** : la part de votre abonnement qui reste pour vous, 20 % sauf si vous la modifiez. Quand il reste moins, les agents s'arrêtent avec leur travail enregistré et reprennent seuls au renouvellement du forfait, si l'heure limite n'est pas passée. Ce que vous utilisez hors de Specrails compte aussi, car c'est le même forfait. Avec **Rien**, ils peuvent tout utiliser.
- **Ajouter aussi une limite en dollars** : ce qu'elles peuvent dépenser au plus, ensemble. Si vous payez à l'usage, c'est la limite que vous voyez d'abord. Quand elles l'atteignent, elles restent en pause jusqu'à ce que vous la releviez. Elle peut être légèrement dépassée, car on ne sait ce que dépense un agent qu'à la fin de son tour. Avec un abonnement, c'est ce que le travail coûterait à l'usage, pas de l'argent [facturé](../insights/1-spend-and-limits.md). Chaque Spec garde aussi sa propre [limite](2-rules-and-limits.md).
- **Agent** et **Chacune**, sous **Modifier** : le même agent pour toutes, et le maximum que chacune peut travailler ou dépenser. Si vous n'y touchez pas, l'agent de chaque mission les construit avec les règles de chaque Spec.

Avant que vous acceptiez, une phrase vous dit combien démarrent, quand, combien à la fois et jusqu'à quelle heure, et ce qu'il reste maintenant de votre forfait.

Pour programmer une seule Spec, choisissez **La laisser se construire seule…** puis, au lieu de **Maintenant**, cette nuit ou **Une autre heure…**. Sur un Intent, c'est sous **Quand et limites…**.

## Avant le départ

Chaque Spec indique **Prête** ou **A besoin de vous**, avec ce qui lui manque et un bouton pour y remédier : un agent dont la session est fermée, des commandes écrites sur un autre ordinateur que vous n'avez pas acceptées, un dossier qui n'est plus à sa place. Tant que ce n'est pas réglé, cette Spec ne démarre pas. Les autres, si.

Une demi-heure avant, vous recevez une notification seulement s'il manque encore quelque chose. Pour une liste qui démarre après minuit, elle arrive à 23:00. Si une autre liste a déjà démarré cette nuit-là, elle n'arrive pas : à partir de là, plus rien ne sonne.

Vous pouvez continuer à modifier une Spec programmée : elle est construite telle qu'elle est à cette heure-là.

Quand vous lancez une Spec à la main, la boîte de dialogue dit aussi s'il manque quelque chose dans son projet, et vous pouvez la lancer quand même.

## Pendant qu'elles travaillent

- Elles démarrent dans l'ordre de la liste, deux à la fois. Modifiez ce nombre dans **Paramètres**, sous **Rails simultanés** : jusqu'à quatre. Une Spec que vous lancez à la main passe devant.
- Les Specs d'une chaîne se construisent l'une après l'autre. Si l'une s'arrête, les suivantes vous attendent, et le reste de la liste continue.
- Elles suivent les mêmes [règles](2-rules-and-limits.md) que toute Spec [construite seule](1-live-or-alone.md). Si la limite d'utilisation du fournisseur est épuisée ou si la connexion tombe, elles attendent et reprennent seules.
- Si deux de suite s'arrêtent pour la même raison, ou à peine démarrées, aucune autre ne démarre avant que vous ne le disiez.
- Rien de ce qui travaille seul ne sonne pendant la nuit, même si vous l'avez lancé à la main.

Du moment où vous programmez quelque chose jusqu'à la fin, Specrails garde l'ordinateur éveillé. Pour un jour au-delà de demain, la boîte de dialogue vous demande s'il faut le garder éveillé jusque-là. Laissez-le branché, écran ouvert, sans quitter Specrails. Si vous le fermez, il se met en veille.

## Le matin {#morning}

À 7:00, ou à l'heure limite si elle est plus tardive, une seule notification résume toute la nuit : combien de Specs ont été livrées, se sont arrêtées ou n'ont pas démarré. La page montre d'abord ce qui vous attend, puis ce qui a été livré et peut déjà être [fusionné](3-verification-review-and-delivery.md#merging).

- Une Spec qui s'est arrêtée offre les mêmes choix que [toute autre](1-live-or-alone.md) : la reprendre en direct, la relancer avec plus de marge ou l'abandonner.
- Une Spec qui était en pause à l'heure limite vous attend aussi. Avec **Continuer maintenant**, elle repart.
- Une Spec qui n'a pas démarré vous attend, toujours enregistrée. Lancez-la maintenant ou laissez-la pour ce soir : elle ne passe jamais seule à la nuit suivante.

## Si vous changez d'avis

- Pour toute la liste : **Lancer maintenant…**, **Modifier l’heure et les limites…**, **Ajouter des Specs…** ou **Tout retirer…**.
- Pour une Spec : faites-la glisser pour changer sa place, ou choisissez **Lancer maintenant…**, **Déplacer à une autre heure…** ou **Retirer de la liste**. Une Spec retirée reste enregistrée.
- Écrivez dans la mission d'une Spec au travail et elle continue avec vous. Après une demi-heure sans message, elle retravaille seule, ou plus tôt si vous choisissez **Le laisser continuer seul…**.

## Sur un autre ordinateur {#another-computer}

Si un projet est dans Specrails Cloud, ses Specs peuvent démarrer sur un autre de vos ordinateurs. Choisissez-le en haut à droite de **Programmées** pour voir ce qu'il a et le modifier d'ici, ou dans **Où** quand vous programmez ou lancez.

- Il doit être allumé, avec Specrails ouvert et à jour, avoir le projet et [accepter ce que vous demandez depuis celui-ci](../cloud/3-ask-another-computer.md#accept-orders).
- L'heure, les agents et l'abonnement sont ceux de cet ordinateur.
- Ce que vous en voyez date de la dernière lecture. **Actualiser** le relit.
- Une Spec qui avait une heure ici quitte cette liste quand vous lui en donnez une là-bas.

## Le demander avec des mots {#words}

- **Dans une mission** : dites « laisse ces trois-là pour cette nuit ». L'agent vous montre sa proposition sur une carte, et rien ne démarre tant que vous ne l'acceptez pas.
- **Depuis votre assistant**, par [MCP](../integrations/5-mcp-server.md) : il peut programmer, modifier, retirer et lancer, et vous raconter la nuit. Avant de programmer ou de lancer quoi que ce soit, il attend votre oui.

## Ce qu'il ne fait pas

Il ne réveille pas un ordinateur en veille, ne fusionne pas, n'accepte pas de commandes à votre place et ne recommence pas chaque nuit.
