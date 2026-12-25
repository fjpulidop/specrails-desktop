# Ce que garde le cloud, et comment le quitter {#keys-and-account}

Specrails Cloud garde une copie chiffrée de ce que contiennent vos profils. Cette page dit ce qu'il garde et pendant combien de temps, qui a les clés, et comment en sortir un ordinateur, un projet ou tout.

## Ce qu'il garde {#what-is-kept}

| Quoi | Pendant combien de temps |
| --- | --- |
| Vos profils et ce qu'ils contiennent, chiffrés | Jusqu'à ce que vous l'en retiriez, ou que vous supprimiez le profil ou le compte |
| Votre nom GitHub, et le nom et le type de chaque ordinateur et téléphone, avec la dernière fois où il a été vu, y compris ceux que vous avez retirés | Jusqu'à ce que vous supprimiez le compte |
| Les demandes entre vos ordinateurs et téléphones, chiffrées | Huit jours. Les plus anciennes sont supprimées peu à peu, à chaque nouvelle demande |
| Ce dont vos ordinateurs ont besoin pour envoyer des notifications à un téléphone, chiffré | Jusqu'à ce que vous les désactiviez, que vous déconnectiez le téléphone ou que vous le retiriez |
| Les copies quotidiennes de tout cela | Cinq semaines environ |

Le serveur ne peut pas lire vos projets, pas même leurs noms. Il voit en revanche combien d'éléments contient chaque profil, leur taille, quand ils changent et quel ordinateur les change. Le reste est dans la [politique de confidentialité](https://specrails.dev/privacy).

## Clés et lettres {#keys}

Chaque profil a ses clés, et seuls les ordinateurs et téléphones que vous laissez entrer les ont.

Comparer les lettres vous permet de savoir que l'autre est bien à vous, sans personne entre les deux. Cela se fait une fois sur chacun des deux. D'ici là, aucun ne donne à l'autre les nouvelles clés quand elles changent, et aucun n'accepte les demandes de l'autre. Si deux de vos ordinateurs ne l'ont pas fait, choisissez **Comparer les lettres…** dans **Paramètres ▸ Profils**.

Les clés changent d'elles-mêmes quand vous retirez un ordinateur ou un téléphone, pas quand vous vous y déconnectez seulement. Au même endroit, vous pouvez aussi choisir **Changer les clés maintenant…**. Dans ce cas, votre code de récupération reste valable.

## Retirer un ordinateur ou un téléphone {#remove}

Faites-le quand vous en perdez un, le vendez ou cessez de l'utiliser. Dans **Paramètres ▸ Profils**, sous **Vos ordinateurs** ou **Vos téléphones**, ouvrez son menu et choisissez **Retirer**.

- Il ne reçoit plus de modifications, et rien de ce qui s'écrit ensuite ne s'y ouvre.
- Ce qu'il avait déjà téléchargé y reste, ainsi que ses projets.
- Si vous aviez un code de récupération, il ne fonctionne plus et vous en recevez un nouveau juste après.
- Un téléphone que vous aviez aussi appairé avec un ordinateur reste appairé. Retirez-le aussi dans **Paramètres ▸ Mobile**, sur chaque ordinateur avec lequel vous l'avez appairé.

## Partir, en partie ou tout à fait {#leave}

Tout cela se trouve dans **Paramètres ▸ Profils** :

| Choisissez | Ce qui se passe |
| --- | --- |
| **Ne plus partager ici**, sur un projet | Sur cet ordinateur, il continue comme projet local. Le cloud et vos autres ordinateurs le gardent |
| **Retirer du cloud**, sur un projet | Il quitte le profil pour tous vos ordinateurs. Chacun de ceux qui l'ont garde sa copie, comme projet local. Si aucun ne l'a ouvert, il est perdu |
| **Supprimer le profil** | Il disparaît du cloud. Ses projets restent sur chaque ordinateur qui les a, comme projets locaux. Celui qu'aucun ordinateur n'a ouvert est perdu |
| **Se déconnecter** | Vos projets restent sur cet ordinateur comme projets locaux. Le cloud et vos autres ordinateurs gardent les leurs |
| **Supprimer le compte…** | Vos profils, le code de récupération et votre nom GitHub sont supprimés, pour tous vos ordinateurs et téléphones |

Rien de tout cela n'enlève un projet d'un ordinateur. Là où il continue comme projet local, il ne reçoit plus de modifications.

## Supprimer le compte {#delete-account}

Choisissez **Supprimer le compte…** et saisissez votre nom GitHub. Les profils avec tout leur contenu, le code de récupération et votre nom GitHub sont supprimés. C'est irréversible, et les copies quotidiennes du serveur mettent jusqu'à cinq semaines environ à l'oublier. L'entreprise qui héberge le serveur fait aussi ses propres copies, et il reste une ligne avec un numéro aléatoire et la date : la [politique de confidentialité](https://specrails.dev/privacy) l'explique.

Avant cela, Specrails vous dit ce qui manque sur cet ordinateur, comme un projet que vous n'y avez jamais ouvert : il ne sera plus que sur les ordinateurs qui l'ont. Si vous le voulez, ouvrez-le ici avant de continuer.

## À garder à l'esprit

- **Créez le code de récupération avant d'en avoir besoin.** Si vous perdez tous vos ordinateurs et n'avez pas de code, personne ne peut ouvrir vos profils sur un nouveau.
- **Le dernier ordinateur.** Si seul celui-ci peut ouvrir vos profils et qu'il n'y a pas de code, vous déconnecter fait perdre ce qui est dans le cloud. Specrails vous avertit avant.
- **Un ordinateur ou un téléphone à vous, déverrouillé**, montre à la personne qui l'a en main ce qu'il vous montre. Le chiffrement ne vous protège pas de cela.
- **Retirer un projet de Specrails** sur un ordinateur ne le sort pas du cloud : vous pouvez l'y rouvrir.
