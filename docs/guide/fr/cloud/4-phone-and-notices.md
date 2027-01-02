# Votre téléphone par le cloud {#cloud-phone}

Avec vos projets dans un [profil dans le cloud](1-profiles.md), Specrails Companion les lit même quand tous vos ordinateurs sont éteints, et vous prévient quand un agent a besoin de vous, même si l'app est fermée. Il suffit de vous connecter à votre compte : il n'y a rien à appairer, et pas besoin du même Wi-Fi.

## Se connecter {#sign-in}

1. Sur votre téléphone, ouvrez [companion.specrails.dev](https://companion.specrails.dev).
2. **Sur un iPhone ou un iPad, ajoutez d'abord l'app à l'écran d'accueil** : touchez Partager, choisissez **Sur l’écran d’accueil** et continuez depuis la nouvelle icône. Un onglet du navigateur oublie ce qu'il garde après une semaine sans visite, et ne reçoit aucune notification.
3. Choisissez **Se connecter avec GitHub**, avec le compte qu'utilisent vos ordinateurs. Le téléphone affiche des lettres pour chacun de vos ordinateurs.
4. Sur un ordinateur, ouvrez **Paramètres ▸ Profils**. Sous **Un téléphone veut entrer**, choisissez **Le laisser entrer…**. Des lettres s'y affichent aussi.
5. Si ce sont les mêmes, choisissez **Ce sont les mêmes** sur le téléphone, puis **Ce sont les mêmes : le laisser entrer** sur l'ordinateur. Sinon, n'allez pas plus loin : quelqu'un pourrait s'être interposé.
6. Laissez Specrails ouvert sur cet ordinateur jusqu'à ce que vos projets apparaissent sur le téléphone.

Dès lors, le téléphone peut lire tous les projets et toutes les missions de tous vos profils.

## Ce que vous pouvez faire depuis le téléphone

Vous lisez vos projets avec leurs Specs, leurs chaînes et leurs missions, et vous voyez ce qui vous y attend et ce qui a été dépensé, tels que vos ordinateurs les ont laissés la dernière fois. Si la connexion se coupe pendant que l'app est ouverte, vous continuez à voir la dernière copie, et de quand elle date. Si vous l'ouvrez sans connexion, elle n'affiche rien tant qu'il n'y en a pas.

Le téléphone peut aussi demander quelque chose à un ordinateur, si vous l'autorisez sur cet ordinateur. Activez **Le laisser demander des choses à cet ordinateur** au moment de laisser entrer le téléphone ou, plus tard, activez son interrupteur sous **Demandes de vos ordinateurs et téléphones**. Il peut demander [les mêmes choses qu'un autre ordinateur](3-ask-another-computer.md#what-you-can-ask), et si cet ordinateur est éteint, votre demande l'attend pendant une heure au plus. Un lancement s'arrête si cet ordinateur n'a pas encore accepté les commandes du projet : acceptez-les là-bas. **Ce que vous avez demandé**, dans les paramètres de l'app, dit ce qu'est devenue chaque demande.

Tant qu'un ordinateur qui accepte les demandes de ce téléphone est allumé, vous pouvez aussi écrire ou modifier une Spec, commencer une mission et choisir [sur quel ordinateur](2-several-computers.md#continue-here) elle continue. Laisser entrer ou retirer un ordinateur et supprimer le compte se fait sur un ordinateur. Vous pouvez aussi [appairer le téléphone avec l'un d'eux](../integrations/4-mobile-companion.md) et travailler directement avec lui.

Tant que l'app est ouverte et qu'un de ces ordinateurs est allumé, les deux se trouvent par le cloud, puis se parlent directement, par une connexion chiffrée. Ce que tu demandes reçoit une réponse aussitôt, tu vois l'agent écrire et l'app indique **En direct**. Si vos réseaux ne le permettent pas, ou si la connexion se coupe, tout continue par le cloud, un peu plus lentement. Pour se trouver, chacun demande à un serveur public de Cloudflare quelle est son adresse internet : rien de toi ne passe par ce serveur.

## Activer les notifications {#notices}

Dans l'app, allez dans **Paramètres ▸ Cloud ▸ Notifications** et choisissez **Activer les notifications**. Votre téléphone vous demande de les autoriser.

| Notification | Quand elle arrive |
| --- | --- |
| **Un agent vous attend** | Il vous demande de choisir, vous pose une question avant la Spec suivante d'un plan, veut modifier un critère, a un travail prêt qui attend votre accord, ou a besoin de quelque chose que vous seul pouvez faire |
| **Votre agent vous a répondu** | L'agent à qui vous avez écrit depuis ce téléphone a terminé sa réponse |
| **Une Spec s’est arrêtée** | Une règle ou un échec l'a arrêtée. Pas quand vous l'arrêtez vous-même |
| **Une Spec est prête**, **Une chaîne est prête** | Elle a été construite seule, elle est livrée et ses vérifications passent, ou elle n'en a pas. Une chaîne vous prévient une seule fois, à la fin |
| **Une Spec s’est terminée sans que ses vérifications passent** | Elle est livrée, mais sa limite s'est épuisée, ou Specrails a échoué plusieurs fois de suite, et ses vérifications échouent |
| **Une Spec a épuisé sa limite après la livraison** | Elle est livrée, mais sa limite s'est épuisée, ou Specrails a échoué plusieurs fois de suite, avant que l'on sache si ses vérifications passent. Si elles étaient encore en cours, une autre notification vous dit comment elles se terminent |
| **Un ordinateur a été retiré** | Vous avez retiré l'un de vos ordinateurs. Ouvrez l'app : d'ici là, il pourrait encore envoyer des notifications à ce téléphone |

Touchez une notification pour aller à sa mission, à sa Spec ou à sa chaîne. Si l'ordinateur qui l'a accepte les demandes de ce téléphone, vous pouvez décider là ; sinon, vous pouvez seulement la lire. S'il y en a plus de trois à la fois, elles arrivent en une seule, qui ouvre **Votre décision est attendue**.

Ce qui ne vous demande rien y est aussi. Sous **Nouveautés**, cet écran garde pendant un jour les Specs et les chaînes que vos agents ont terminées seuls, et leurs réponses à ce que vous avez écrit depuis ce téléphone, même si les notifications sont désactivées.

Si l'app était ouverte en arrière-plan, il se peut qu'un iPhone la ramène seulement au premier plan, telle que vous l'aviez laissée. C'est alors l'app elle-même qui vous dit ce que vous n'avez pas encore vu. Dès qu'elle l'a fait, les notifications disparaissent de l'écran du téléphone.

Sur l'écran où vous les activez :

- **Ce qu’elles disent.** Au départ, elles arrivent **Sans noms** : elles ne disent pas de quel projet ni de quelle Spec il s'agit, car le téléphone les affiche même verrouillé. **Avec les noms**, elles le disent.
- **Qui les envoie.** Désactivez l'interrupteur des ordinateurs dont vous ne voulez recevoir aucune notification.
- **M’envoyer un test** vérifie qu'elles arrivent.

## Quand aucune notification n'arrive {#no-notices}

- **Ce sont vos ordinateurs qui les envoient.** Un ordinateur éteint, en veille, avec Specrails fermé ou qui n'arrive pas à joindre Specrails Cloud n'envoie rien.
- **Vous n'avez pas comparé les lettres avec cet ordinateur-là.** En laissant entrer le téléphone, vous les comparez avec un seul. Pour qu'un autre envoie des notifications, ou accepte des demandes, choisissez-y **Comparer les lettres…**, dans **Paramètres ▸ Profils**.
- **Elles sont désactivées là-bas.** Sur cet ordinateur-là, **Envoyer des notifications à ce téléphone** doit être activé, dans **Paramètres ▸ Profils**.
- **Certains projets n'en envoient aucune** : ceux de **Local**, et ceux que vous avez désactivés dans **Paramètres ▸ Notifications** sur cet ordinateur-là.
- **Cela date d'avant.** Vous n'êtes pas prévenu de ce qui attendait déjà quand vous les avez activées, de ce qui s'est passé il y a plus de six heures, ni de ce qui attend depuis plus d'un jour.
- **Vous avez l'app sous les yeux.** C'est elle qui vous dit ce qu'il y a de nouveau. Juste après avoir rangé le téléphone, une notification peut mettre un peu plus d'une minute.
- **Vous avez répondu avant.** Ce à quoi on peut répondre sur l'ordinateur attend une minute avant d'arriver au téléphone.
- **Une question que l'agent pose avec ses mots**, sans options à choisir, n'est signalée que si vous lui aviez écrit depuis ce téléphone.
- **Vous n'avez pas ouvert l'app depuis longtemps.** Au bout de six semaines environ, elles s'arrêtent. L'écran indique jusqu'à quel jour elles arrivent.
- **Un iPhone plus ancien.** Il faut iOS 16.4 ou une version ultérieure.

## À garder à l'esprit

- **On se connecte à une seule adresse**, companion.specrails.dev. L'app de specrails.dev/companion-app sert à appairer.
- **Les deux façons vont ensemble.** Vous pouvez aussi appairer ce téléphone avec un ordinateur. L'app en montre une à la fois, d'abord la connexion directe. Pour voir la copie du cloud, choisissez **Lire depuis le cloud** dans **Paramètres ▸ Cloud**.
- **Quand les clés d'un profil changent**, l'app n'en montre rien tant qu'un de vos ordinateurs, avec Specrails ouvert, ne l'a pas préparé de nouveau.
- **Se déconnecter**, dans les paramètres de l'app, efface du téléphone tout ce qui vient du cloud. Vos projets restent où ils étaient.
- **Si vous perdez le téléphone, [retirez-le](5-keys-and-account.md#remove).** Quelqu'un qui l'a en main, déverrouillé, peut lire vos projets, et demander des choses aux ordinateurs qui acceptent ses demandes.
