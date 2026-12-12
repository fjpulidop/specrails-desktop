# Repérez-vous

Specrails a deux modes pour un même projet. Mission, où vous commencez, est une conversation avec un agent. Le Tableau montre vos specs et les exécutions qui les construisent.

## Mission ou Tableau

Passez de l'un à l'autre avec **Mission** et **Tableau** en haut de la barre latérale gauche. Rien n'est perdu : une spec créée dans une mission figure sur le Tableau, et une exécution lancée depuis le Tableau apparaît dans le panneau latéral de la mission. Sur une nouvelle installation, le sélecteur apparaît avec votre première spec ou votre premier rail ; voir [ce qui apparaît, et quand](9-glossary.md#interface-level).

| | Mission | Tableau |
| --- | --- | --- |
| **Ce que vous voyez** | Une conversation | Des listes de specs, et des rails qui les exécutent |
| **Comment vous travaillez** | Vous dites ce que vous voulez ; l'agent le fait ou le propose | Vous choisissez des specs, les placez sur des rails et les lancez |
| **Idéal pour** | Explorer, décider, petits changements, ne pas savoir par où commencer | Planifier beaucoup de specs, en exécuter plusieurs à la fois |
| **Qui lance les exécutions** | L'agent, dans le niveau que vous autorisez, ou vous | Vous |

Une bonne règle : commencez dans Mission. Passez au Tableau quand vous savez quoi construire et voulez organiser ou exécuter plusieurs specs. Vous pouvez quand même solliciter l'agent depuis le Tableau : **Cmd+Shift+A** (**Ctrl+Shift+A**) y ouvre le chat de l'agent.

## Mission

Choisissez **Nouvelle mission** et écrivez ce que vous voulez dans la zone de saisie. Avant d'envoyer, vérifiez trois choses :

- **Le projet** sur lequel l'agent travaillera, ainsi que le modèle d'IA et l'effort.
- **Le niveau** : ce que l'agent a le droit de faire. Cliquez dessus ou appuyez sur **Shift+Tab** pour le changer. Une nouvelle installation démarre en **Autonome**.

| Niveau | L'agent peut |
| --- | --- |
| **Observer** | Seulement lire |
| **Modifier** | Créer et changer des choses que vous pouvez annuler |
| **Opérer** | Aussi lancer des exécutions d'IA, qui coûtent de l'argent |
| **Autonome** | Aussi supprimer et arrêter des choses |

- **Partir d'un problème**, si vous ne savez pas quoi demander : l'agent convient d'abord avec vous de l'[intent](../missions/6-intent-mode.md).

Le **panneau latéral** à droite ouvre le travail sans quitter la conversation : **Jobs**, **Specs**, **Analytics**, **Navigateur**, **Terminal** et **Fichiers**. Il démarre masqué ; affichez-le avec le bouton à l'extrémité droite de la barre de titre.

Ensuite : [votre première mission](../missions/1-first-mission.md).

## Tableau

Le Tableau montre les [specs](../specs/1-specs-and-the-backlog.md) du projet et ses [rails](../pipeline/1-rails-and-jobs.md). Ajoutez une spec, glissez-la sur un rail et appuyez sur lecture. Le rail la construit dans une copie séparée de votre code : plusieurs rails peuvent donc tourner en même temps. Quand une exécution se termine, le rail demande votre revue.

Sur le Tableau, la barre latérale droite contient les pages du projet : **Tableau de bord**, **Jobs**, **Analytics**, **Code** et **Paramètres du projet**.

## Ce que les deux modes partagent

- **Barre latérale gauche** : le sélecteur de mode, **Loops**, **Plugins**, et vos projets avec leurs missions. Chaque barre latérale est affichée ou masquée. Utilisez les boutons aux extrémités de la barre de titre ; faites glisser le bord d'une barre latérale pour la redimensionner.
- **Barre de titre** : **Tableau en direct**, **Analytics de tous les projets**, **Companion**, **Docs**, **Paramètres** et **À traiter**. Avec un thème Graphite, un soleil ou une lune bascule entre clair et sombre. Voir [recherche, À traiter et Tableau en direct](7-search-inbox-and-live-board.md).
- Les boutons **Précédent** et **Avancer** de la barre de titre ramènent aux endroits déjà visités. Faites un clic droit sur l'un d'eux pour voir la liste.

Dans l'application native, les Paramètres s'ouvrent dans leur propre fenêtre, tout comme une [mission](../missions/5-mission-windows.md). Dans Mission, c'est aussi le cas des Loops, des Plugins et des détails d'un job.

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
| **Cmd+Shift+B** | Tableau en direct |
| **Option+Cmd+1** à **9** | Changer de projet |
| **Cmd+[**, **Cmd+]** (aussi **Alt+←**, **Alt+→**) | Précédent, suivant |
| **Cmd+Z** | Annuler le dernier changement |

Dans une mission :

| Touches | Effet |
| --- | --- |
| **Shift+Tab** | Changer le niveau de l'agent |
| **↑** | Rappeler votre dernier prompt, depuis une zone de saisie vide |
| **Option+R** | Aller à la barre d'exécution de la mission |
| **P**, **H** | Mettre en pause ou remettre l'Intent, la barre d'exécution étant ciblée |
| **Option+Cmd+[**, **Option+Cmd+]** | Passer d'un panneau divisé à l'autre |
| **Cmd+Shift+Enter** | Agrandir ou restaurer un panneau |

Sur le Tableau :

| Touches | Effet |
| --- | --- |
| **Cmd+1** à **5** | Tableau de bord, Jobs, Analytics, Agents, Code |
| **Cmd+Shift+A** | Chat de l'agent |
| **X** | Sélectionner la spec ciblée |
| **M** | Déplacer la spec ciblée vers un statut ou un rail |
| **Cmd+A** | Sélectionner toutes les specs de la colonne |
