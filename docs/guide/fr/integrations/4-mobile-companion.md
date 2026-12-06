# Le compagnon mobile {#mobile-companion}

Specrails Companion est l'app pour téléphone et tablette de votre Specrails Desktop. Ce n'est pas qu'une fenêtre sur vos rails : vous y relisez une livraison et la décidez, répondez à ce qui vous attend, suivez une mission pendant que l'agent écrit, et lancez le travail suivant.

## Appairer votre téléphone

L'appairage se fait avec deux QR codes, sans rien taper :

1. Sur Desktop, ouvrez **Réglages ▸ Mobile**, activez l'accès et choisissez **Appairer le compagnon web**. Un QR code s'affiche.
2. Dans l'app Companion, choisissez **Connecter à Desktop** et scannez-le.
3. Le téléphone affiche un second QR code : présentez-le à la caméra du Mac ; Desktop confirme l'appairage.

Vous pouvez appairer le même téléphone à plusieurs Desktop (le Mac du travail et celui de la maison, par exemple). Dans l'app, **Réglages ▸ Desktops appairés** les liste, et le titre de l'accueil bascule de l'un à l'autre.

## Ce que vous pouvez faire depuis le téléphone

- **Aujourd'hui.** En haut de l'accueil : ce qui vous attend, ce qui tourne, ce qui a été livré aujourd'hui et la dépense du jour. Ouvrez-le pour les limites d'usage de chaque fournisseur et vos plafonds de budget, que vous pouvez y régler.
- **Boîte de réception.** Répondez à la question d'un agent, reprenez une exécution en pause (même au-delà de son plafond de coût), relancez une exécution échouée, créez une pull request en brouillon, approuvez ou refusez. Reportez ou marquez une ligne comme faite : Desktop et le MCP voient la même chose. **Voir les options** liste tout ce que Desktop propose pour une ligne et que le téléphone peut exécuter.
- **Livraisons.** Lisez la revue d'une livraison (ce qui a changé, comment c'est vérifié, ce qu'il faut regarder, l'aperçu de fusion, la CI et le diff de chaque fichier), puis décidez : créer la pull request, fusionner, demander des changements avec une note, corriger la CI ou abandonner. Une étape irréversible affiche exactement ce qu'elle fera et attend votre **Oui**.
- **Missions.** Toutes vos missions, tous projets confondus, avec recherche et favorites. Suivez la réponse pendant que l'agent l'écrit, mettez un message en file ou réorientez le travail en cours, joignez une photo, une capture ou un fichier, décidez les cartes de la mission (créer la spec, l'affecter, la construire dans Intent ou sur un rail, corriger la CI de la PR), continuez après une limite d'usage et mettez en pause ou transmettez son Intent. Renommez, archivez, mettez à la corbeille (avec Annuler) ou ajoutez aux favorites — les mêmes favorites que sur Desktop.
- **Tableau et rails.** Créez des specs (rapide, exploration ou rédigée), modifiez-les (titre, description, une photo), déplacez-les ; lancez des rails avec la prévision de coût de Desktop et suivez leurs logs en direct. Une exécution échouée explique pourquoi elle s'est arrêtée.
- **Tablettes.** Sur un grand écran, les Missions affichent la liste à côté de la conversation (et deux missions côte à côte), les Livraisons affichent les fichiers à côté du diff ouvert, et le tableau peut afficher une colonne par statut. Avec un clavier, **⌘↵** envoie, **Échap** revient en arrière et **⌘1–3** change de section.

## Permissions

Le téléphone suit les mêmes interrupteurs que le MCP : **Réglages ▸ MCP** décide ce qu'il peut faire (écrire, dépenser de l'argent, faire des actions irréversibles). Dans **Réglages ▸ Mobile**, chaque appareil appairé peut être limité à certains projets ; les missions et les décisions demandent tous les projets.

## Loin de votre Wi-Fi

Le téléphone parle directement à votre Mac — rien ne passe par un service cloud. Sur le même Wi-Fi, ça fonctionne tout seul. Hors de chez vous, mettez les deux appareils sur le même réseau privé avec un VPN comme **Tailscale** : installez-le sur le Mac et sur le téléphone, connectez-vous au même compte, et Companion rejoint votre Mac comme à la maison.

Si l'appairage ou la reconnexion échoue :

- Vérifiez que les deux appareils sont sur le même Wi-Fi (ou le même réseau Tailscale) et que le réseau n'isole pas les appareils entre eux.
- Vérifiez que Desktop est ouvert et que **Réglages ▸ Mobile** indique l'accès activé.
- Rouvrez l'écran d'appairage pour obtenir un nouveau QR code.

## À garder à l'esprit

- **Notifications locales.** Le téléphone vous prévient quand un rail ou un loop se termine et quand quelque chose vous attend, tant que l'app est ouverte. Il ne reçoit pas de push quand elle est fermée : rien ne quitte votre réseau.
- **Gardez le bureau éveillé.** Companion parle à un Desktop en cours d'exécution ; si votre Mac se met en veille ou que l'app se ferme, les mises à jour en direct se mettent en pause jusqu'à son retour.
