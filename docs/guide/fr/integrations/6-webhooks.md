# Prévenir d'autres outils avec des webhooks

Un webhook envoie un message à un autre outil, comme un chat d'équipe ou votre CI, quand une Spec change d'état. Configurez-les dans **Paramètres ▸ Webhooks**.

## En ajouter un

1. Saisissez l'**URL du webhook**.
2. Choisissez les événements : **Spec démarrée** (elle est en construction, en direct ou seule), **Spec livrée**, **Spec arrêtée**, **Spec fermée** et **Spec abandonnée**.
3. Ajoutez si vous le souhaitez un secret de signature. Chaque requête est alors signée dans l'en-tête `X-Specrails-Signature`, pour que le destinataire puisse vérifier qu'elle vient de votre Specrails.
4. Choisissez **Ajouter le webhook**, puis **Envoyer un ping de test** pour l'essayer.

**Désactiver** met un webhook en pause sans le supprimer.

## Ce qu'il transporte

Chaque message nomme l'événement et la Spec : son numéro et son titre, l'état qu'elle a quitté et celui qu'elle a atteint, si elle est construite en direct ou seule, la règle qui l'a arrêtée, et sa pull request une fois livrée. Il ne transporte jamais le texte de la Spec, votre code ni vos conversations. Les requêtes partent de votre ordinateur, l'adresse doit donc être joignable depuis lui.
