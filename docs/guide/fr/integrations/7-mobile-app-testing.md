# Tester des applications mobiles

Avec le plugin Tapflow, Specrails compile votre application iOS ou Android, l'ouvre sur un simulateur dans une fenêtre, et vous laisse, vous ou l'agent, l'essayer. Rien n'est publié ni fusionné.

## Ce qu'il vous faut

**Un Mac avec Apple Silicon.** Tapflow ne fonctionne ni sous Windows, ni sous Linux, ni sur les Mac Intel, que ce soit pour iOS ou pour Android. Sur ces ordinateurs, sa carte dans Plugins indique **Non disponible**.

| Pour tester sur | Il vous faut aussi |
| --- | --- |
| **Simulateur iOS** | Xcode 26 ou 27 |
| **Émulateur Android** | Le SDK Android ; la configuration peut l'installer pour vous |

Cela marche avec les applications iOS et Android natives, Flutter, React Native et Expo. Les applications tournent sur des simulateurs et des émulateurs, pas sur un vrai téléphone.

## La configurer

1. Ouvrez **Plugins** dans la barre latérale gauche et choisissez **Installer** sur la carte **Tapflow**.
2. Appuyez sur **Installer**. La configuration s'exécute dans un terminal, juste là. Répondez à ses questions : elle peut demander le mot de passe de votre Mac, installer le SDK Android ou ouvrir les Réglages Système.
3. Quand elle se termine, activez Tapflow avec son interrupteur.

Activez-le seulement pendant vos tests. **Configurer iOS et Android** relance la configuration.

## Lancer votre application

Il y a trois façons :

- **Après une livraison.** La mission affiche une carte **Tester sur appareil mobile**. Appuyez sur **Tester sur l'appareil**, ou choisissez **iOS**, **Android** ou **Les deux**. **Pas maintenant** la masque.
- **À tout moment.** Ouvrez **Loops**, trouvez **Tester sur appareil mobile** et appuyez sur **Lancer sur un appareil…**. Choisissez le projet, ce qu'il faut tester (**Code actuel**, **Une livraison en revue** ou **Une branche**), la plateforme et, si vous le souhaitez, l'appareil. Appuyez sur **Lancer sur l'appareil**.
- **Demander à l'agent.** Dans une mission, dites « lance l'app sur l'iPhone ». Pendant que vous construisez dans [Intent](../missions/6-intent-mode.md), il exécute le code de cet Intent.

Quand l'application est prête, son appareil s'ouvre dans une fenêtre. Utilisez la souris comme votre doigt. **Ouvrir** sur la carte ramène la fenêtre. Environ une minute après sa fermeture, l'appareil s'éteint pour libérer de la mémoire.

## Voir vos changements en direct

Une fois que la mission a lancé l'application, la carte montre comment vos modifications lui parviennent :

| Votre application | Ce qui se passe |
| --- | --- |
| **React Native, Expo** | **Fast Refresh** : les fichiers enregistrés s'appliquent d'eux-mêmes |
| **Flutter** | **Hot reload** : les fichiers enregistrés s'appliquent d'eux-mêmes. **Hot restart** relance le code de l'application |
| **iOS ou Android natif** | Appuyez sur **Recompiler** pour compiler et rouvrir l'application sur le même appareil |

## Regarder à l'intérieur de l'application

La carte d'une application en cours d'exécution propose aussi :

- **Journaux de l'app** : ce que l'application écrit pendant qu'elle tourne, et ses plantages.
- **Contrôles de l'appareil** : changer la position, ouvrir un lien, envoyer une notification push, régler les permissions, passer du clair au sombre, et plus encore. Certains ne valent que pour une plateforme, et l'application le signale.
- **Debug** : le CPU et la mémoire de l'application. Sur iOS, aussi ses requêtes réseau.

## Lancer les tests

**Lancer les tests** sur la carte exécute les tests que votre projet a déjà, et ses linters. Si quelque chose échoue, vous voyez quel test et où.

L'agent peut aussi enregistrer des **flows d'application** : de courts scripts qui parcourent l'application en touchant l'écran et vérifient le résultat. Demandez-lui-en un, par exemple « enregistre un flow qui se connecte et ouvre le panier ». Dès qu'il existe un flow, **Flows** à côté de la zone de message en lance un ou **Tout exécuter**.

## Si quelque chose ne va pas

- **Tapflow est désactivé.** Activez-le dans **Plugins ▸ Tapflow**.
- **La signature Android n'est pas configurée sur ce Mac.** La compilation a besoin d'un fichier de signature qui n'est pas sur votre Mac. Choisissez **Configurer la signature**, ou **Signer avec une clé temporaire** pour essayer l'application malgré tout.
- **Une application sur l'appareil gêne.** Une application avec une autre signature est déjà installée. Appuyez sur le bouton **Désinstaller** ; les données de cette application sur l'émulateur sont perdues.
- **L'appareil est verrouillé.** Ouvrez-le, saisissez son code PIN et appuyez sur **Relancer**.
- **La compilation échoue.** **Ouvrir le journal** montre chaque étape.
