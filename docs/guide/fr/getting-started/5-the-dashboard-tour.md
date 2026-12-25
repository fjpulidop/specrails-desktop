# Repérez-vous

Specrails a deux modes pour un même projet. Mission, où vous commencez, est une conversation avec un agent. Le Tableau montre vos Specs et les rails qui les construisent.

## Mission ou Tableau

Passez de l'un à l'autre avec **Mission** et **Tableau** en haut de la barre latérale gauche. Rien n'est perdu : une Spec enregistrée dans une mission figure sur le Tableau, et une Spec lancée depuis le Tableau ouvre sa propre conversation. Sur une nouvelle installation, le sélecteur apparaît avec votre première Spec ; voir [ce qui apparaît, et quand](8-glossary.md#interface-level).

| | Mission | Tableau |
| --- | --- | --- |
| **Ce que vous voyez** | Une conversation | Vos Specs, et les rails qui les construisent |
| **Comment vous travaillez** | Vous dites ce que vous voulez ; l'agent le définit avec vous et le construit | Vous parcourez toutes les Specs d'un coup d'œil, les lancez, les enchaînez et les suivez |
| **Idéal pour** | Explorer, décider, construire avec l'agent | Tout voir, laisser plusieurs Specs se construire en même temps |

Une bonne règle : commencez dans Mission. Passez au Tableau pour voir où en est chaque Spec.

## Mission

Choisissez **Nouvelle mission**, choisissez le projet, le modèle d'IA et l'effort, et écrivez ce que vous voulez. Voir [votre première mission](../missions/1-first-mission.md).

Le **panneau latéral** à droite ouvre le travail sans quitter la conversation : **Rails**, **Specs**, **Statistiques**, **Navigateur**, **Terminal** et **Fichiers**. Il démarre masqué ; affichez-le avec le bouton à l'extrémité droite de la barre de titre.

## Tableau

Le Tableau montre les [Specs](../specs/1-specs-and-the-board.md) du projet, chaque carte avec l'état de sa Spec. À côté, les [rails](../building/1-live-or-alone.md#rails-list) listent les Specs que l'agent construit seul, avec les [chaînes](../building/4-chains.md) au-dessus. **Nouvelle Spec** ouvre une nouvelle mission : chaque Spec naît d'une conversation.

La barre latérale droite contient les pages du projet : **Tableau**, **Statistiques**, **Code** et **Paramètres du projet**.

## Ce que les deux modes partagent

- **Barre latérale gauche** : le sélecteur de mode, **Plugins**, et vos projets avec leurs missions. Chaque barre latérale est affichée ou masquée. Utilisez les boutons aux extrémités de la barre de titre ; faites glisser le bord d'une barre latérale pour la redimensionner.
- **Barre de titre** : **Statistiques de tous les projets**, **Companion**, **Docs**, **Paramètres** et [À traiter](7-the-inbox.md). Avec un thème Graphite, un soleil ou une lune bascule entre clair et sombre.
- **Profils**, à gauche de la barre de titre, choisit les projets que vous voyez : ceux qui sont seulement sur cet ordinateur, ou ceux d'un [profil dans le cloud](../cloud/1-profiles.md).
- Les boutons **Précédent** et **Suivant** de la barre de titre ramènent aux endroits déjà visités. Faites un clic droit sur l'un d'eux pour voir la liste.

Dans l'application native, les Paramètres s'ouvrent dans leur propre fenêtre, tout comme une [mission](../missions/5-mission-windows.md).

## Chercher et agir avec ⌘K

Appuyez sur **Cmd+K** (**Ctrl+K** sous Windows et Linux). Avec un champ vide, **Reprendre** liste vos missions les plus récentes ; **Cmd/Ctrl+1** à **6** en ouvre une directement. Tapez pour chercher des missions, des projets et des Specs, ou commencez par un préfixe pour chercher dans une seule source :

| Préfixe | Cherche |
| --- | --- |
| `#` | Les Specs du projet ouvert ; `#12` trouve la Spec 12 |
| `@` | Les missions, par titre et contenu de la conversation |
| `/` | Les paramètres de Desktop et du projet, ouverts au bon bloc |
| `f:` | Les fichiers du projet ouvert |
| `?` | Les pages et les titres de ce guide |
| `>` | Les actions |

La recherche ignore la casse et les accents. Les actions n'apparaissent que là où elles fonctionnent, et chacune affiche son raccourci clavier.

## La barre d'état

La barre du bas reste vide tant qu'il n'y a rien à signaler :

- **Connexion** n'affiche **Reconnexion…** ou **Hors ligne** que lorsque l'application perd son serveur local.
- **Mise à jour** apparaît quand une nouvelle version est prête. Voir les [mises à jour](../settings/5-updates.md).
- **Utilisation du forfait** affiche le fournisseur le plus proche de sa limite d'abonnement : orange à partir de 80 %, rouge à partir de 90 %. Cliquez dessus pour les détails.
- **Ressources de l'app** apparaît pendant que du travail s'exécute : CPU, mémoire et processus. Dans l'application native, **Garder l'ordinateur éveillé** se trouve aussi ici.
- Le **bouton du terminal** ouvre le [terminal du projet](../insights/2-the-integrated-terminal.md).

## Raccourcis clavier {#shortcuts}

Appuyez sur **?** pour la liste complète ; son champ de recherche cherche aussi dans ce guide. Sous Windows et Linux, utilisez **Ctrl** à la place de **Cmd** et **Alt** à la place de **Option**, sauf indication contraire du tableau.

| Touches | Effet |
| --- | --- |
| **Cmd+K** | Rechercher et lancer des actions |
| **Cmd+B**, **Option+Cmd+B** | Afficher ou masquer la barre latérale gauche ou droite |
| **Cmd+J** | Afficher ou masquer le terminal |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | À traiter |
| **Option+Cmd+1** à **9** | Changer de projet |
| **Cmd+[**, **Cmd+]** (aussi **Alt+←**, **Alt+→**) | Précédent, suivant |
| **Cmd+Z** | Annuler le dernier changement |

Dans une mission :

| Touches | Effet |
| --- | --- |
| **↑** | Modifier un message en file d'attente, quand la zone de message est vide |
| **/**, **@** | Commandes, mentions |
| **Esc** | Interrompre le tour de l'agent |
| **Option+Cmd+[**, **Option+Cmd+]** | Passer d'un panneau divisé à l'autre |
| **Cmd+Shift+Enter** | Agrandir ou restaurer un panneau |

Sur le Tableau :

| Touches | Effet |
| --- | --- |
| **J**, **K** | Spec suivante, précédente |
| **X** | Sélectionner la Spec ciblée |
| **M** | Déplacer la Spec ciblée |
| **Cmd+A** | Sélectionner toutes les Specs de la colonne |
