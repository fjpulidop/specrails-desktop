# Demander à un autre ordinateur de construire {#ask-another-computer}

Vous pouvez être devant un ordinateur et laisser un autre des vôtres faire le travail : vous demandez depuis l'ordinateur portable, et celui de la maison construit. Il travaille avec ses propres agents, et ce qu'il dépense compte là-bas.

## Accepter les demandes là-bas {#accept-orders}

Au départ, aucun ordinateur n'accepte les demandes d'un autre. Cela s'active devant celui qui fera le travail :

1. Sur cet ordinateur-là, ouvrez **Paramètres ▸ Profils** et trouvez **Demandes de vos ordinateurs et téléphones**.
2. Activez l'interrupteur de l'ordinateur depuis lequel vous allez demander. Si les lettres des deux n'y ont jamais été comparées, il vous demande de le faire d'abord.
3. Lisez ce que vous autorisez et choisissez **Accepter ses demandes**.

Cela ne vaut que dans un sens. Pour que chacun puisse demander à l'autre, activez-le sur les deux. Vous le désactivez au même endroit.

## Choisir où construire {#where}

**La laisser se construire seule…**, sur une Spec, et **Construire le plan…**, sur une chaîne, ont une liste appelée **Où** : **Cet ordinateur** et les autres. Choisissez-en un autre et Specrails lui demande ce qu'il a. Vous voyez ce qui manque là-bas, quels agents et quels modèles il peut utiliser et combien de Specs il a déjà sur des rails. Choisissez ensuite **Lancer sur**, suivi de son nom.

Là-bas, une Spec est toujours construite [seule, sur un rail](../building/1-live-or-alone.md), avec ses règles. Vous la suivez d'ici.

## Programmer là-bas {#schedule-there}

Si un projet est dans Specrails Cloud, ses Specs peuvent démarrer sur un autre de vos ordinateurs. Choisissez-le en haut à droite de [Programmées](../building/7-scheduled.md) pour voir ce qu'il a et le modifier d'ici, ou dans **Où** quand vous programmez ou lancez.

- Il doit être allumé, avec Specrails ouvert et à jour, avoir le projet et [accepter ce que vous demandez depuis celui-ci](#accept-orders). S'il ne répond pas, rien ne reste en attente : vous réessayez.
- L'heure, les agents et l'abonnement sont ceux de cet ordinateur.
- Ce que vous en voyez date de la dernière lecture. **Actualiser** le relit.
- Une Spec qui avait une heure sur cet ordinateur la perd quand vous lui en donnez une là-bas.

## Ce que vous pouvez demander {#what-you-can-ask}

- **Pour une Spec** : la construire, l'arrêter, accepter ou refuser la modification d'un critère, la livrer ou l'abandonner. Depuis un ordinateur, on l'abandonne une fois arrêtée ; depuis le téléphone, même en cours de construction, et elle est alors d'abord arrêtée.
- **Pour une chaîne** : la lancer ou la mettre en pause.
- **Pour une mission** : écrire à son agent, répondre à ce qu'il demande ou l'interrompre.
- **Pour ce qui est programmé** : [lui donner une heure, le modifier ou le lancer maintenant](#schedule-there).

Vous le demandez depuis le panneau de la Spec, la carte de la chaîne ou la mission. Si la Spec, la chaîne ou la question n'est plus telle que vous l'avez vue, l'autre ordinateur ne fait rien et vous en êtes averti.

## Ce que vous ne pouvez pas demander

Il n'y a rien d'autre que cette liste. Aucune demande ne peut fusionner, envoyer une commande, ni modifier les règles ou les limites de dépense de cet ordinateur. Parmi ses paramètres, deux seulement : rester éveillé pendant qu'il travaille et le nombre de Specs qu'il construit à la fois. Mais les paramètres, les règles et les limites d'un projet d'un profil sont les mêmes sur tous vos ordinateurs : si vous en changez un ici, il change là-bas. Quand un agent demande votre accord avant de faire quelque chose hors de Specrails, vous lui répondez sur l'ordinateur où il travaille. Depuis [votre téléphone](4-phone-and-notices.md), quand cet ordinateur est allumé, vous pouvez aussi fusionner et modifier les paramètres, les règles et les limites de vos projets.

## Quand l'autre ordinateur ne répond pas {#no-answer}

L'autre ordinateur doit être allumé, éveillé et avec Specrails en marche. Fermer la fenêtre ne quitte pas Specrails : il continue dans la barre des menus sur un Mac, et dans la zone de notification sous Windows et Linux. Si cet ordinateur n'est pas là, ce que vous avez demandé l'attend pendant une heure, ou dix minutes s'il s'agissait d'arrêter quelque chose. D'ici là, vous pouvez choisir **Annuler**. Passé ce délai, ce n'est plus fait, et Specrails indique que l'ordinateur n'était pas là.

**Demandes envoyées et reçues**, dans **Paramètres ▸ Profils**, liste les 90 derniers jours sur les deux ordinateurs : ce qui a été demandé, quand, et comment cela s'est terminé. Ce que disait un message n'y est pas conservé.

## À garder à l'esprit

- **Gardez-le éveillé.** Activez-y [Garder l'ordinateur éveillé](../insights/4-background-processes.md). Un ordinateur portable fermé peut se mettre en veille malgré tout.
- **Il construit à partir du dépôt distant.** Faites d'abord un push de ce que l'autre ordinateur doit avoir.
- **Commandes.** Un lancement là-bas y accepte aussi les commandes du projet que vous aviez acceptées ici. Toute autre commande bloque le lancement jusqu'à ce que vous l'acceptiez sur cet ordinateur-là.
- **Ce sont ses limites qui comptent.** Si une limite de dépense de cet ordinateur-là est épuisée, il ne lance rien.
- **Votre téléphone aussi peut demander**, si cet ordinateur-là accepte ses demandes. Voir [votre téléphone par le cloud](4-phone-and-notices.md).
