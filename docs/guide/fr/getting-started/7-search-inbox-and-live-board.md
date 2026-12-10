# Recherche, À traiter et Tableau en direct

Trois endroits vous aident à suivre plusieurs projets à la fois : la palette de commandes trouve des éléments et exécute des actions, la liste **À traiter** recense ce qui vous attend, et le Tableau en direct affiche toutes les exécutions dans une seule vue.

## Chercher et agir avec ⌘K

Appuyez sur **Cmd+K** (**Ctrl+K** sous Windows et Linux). Quand la zone est vide, **Reprendre** liste vos missions et jobs les plus récents ; **Cmd/Ctrl+1** à **6** en ouvre un directement. Tapez pour chercher dans les missions, les projets, les specs et les jobs récents, ou commencez par un préfixe pour chercher dans une seule source :

| Préfixe | Cherche dans |
| --- | --- |
| `#` | Les specs du projet ouvert ; `#12` trouve la spec 12 |
| `@` | Les missions, par titre et par contenu de conversation |
| `/` | Les paramètres de Desktop et du projet, ouverts au bon bloc |
| `f:` | Les fichiers du projet ouvert |
| `log:` | Un index compact des logs de jobs : commandes, noms de loops, phases et diagnostics d'échec |
| `?` | Les pages et les titres de ce guide |
| `>` | Les actions : nouvelle spec, lancer ou déplacer une spec, ouvrir sa revue, remettre ou suspendre un Intent, changer de thème ou de mode, exécuter un loop, annuler, et plus encore |

La recherche ignore la casse et les accents. Les actions n'apparaissent que là où elles fonctionnent, et chacune affiche son raccourci clavier.

## Traiter la liste À traiter {#inbox}

Le bouton **À traiter** de la barre de titre (**Cmd+Shift+I**, **Ctrl+Alt+I** sous Windows et Linux) ouvre la liste **Attention requise** : revues prêtes à décider, questions auxquelles un agent attend une réponse, exécutions en échec ou bloquées, exécutions en pause à une limite de dépense, mises à jour Jira qui n'ont pas pu se synchroniser, jalons en pause et cartes de mission qui attendent votre décision, regroupés par projet.

Chaque ligne a un bouton principal, comme **Ouvrir la revue**, **Répondre**, **Reprendre**, **Réessayer** ou **Relever le plafond**. **Plus d'actions** propose **Reporter d'1 heure**, **Reporter à demain**, **Terminé**, **Marquer comme lu** ou **Marquer comme non lu**, ainsi que couper les notifications du projet. Un élément reporté ou terminé revient de lui-même si son état change.

## Suivre toutes les exécutions sur le Tableau en direct {#live-board}

Ouvrez le **Tableau en direct** depuis la barre de titre ou avec **Cmd+Shift+B** (**Ctrl+Shift+B**). **Par état** affiche **Attention requise** (les mêmes éléments et le même compteur que la liste À traiter), **En cours** et **Terminé aujourd'hui** ; **Par mission** regroupe les exécutions sous la mission qui les a lancées. Chaque carte affiche l'état de l'exécution, l'étape, le moteur, le temps écoulé, le coût quand il est connu et la même action principale que dans la liste À traiter. Le coût d'une exécution est marqué d'un **~** quand il s'agit d'une estimation. Filtrez par projet, type ou moteur. Dans l'application native, le tableau s'ouvre dans sa propre fenêtre, que vous pouvez garder sur un second écran.

## Choisir vos notifications {#attention}

Specrails vous prévient quand quelque chose a besoin de vous. La façon dont il vous prévient dépend de l'endroit où vous êtes :

- **Hors de l'application** : une notification système.
- **Dans l'application, ailleurs** : un petit toast.
- **Vous êtes déjà en train de le regarder** : rien. Une exécution figée fait exception : elle vous notifie toujours.

Dans **Paramètres ▸ Notifications**, **M'avertir** active ou désactive tout. Sous **M'avertir pour**, choisissez ce que vous voulez entendre :

| Catégorie | Vous êtes prévenu quand |
| --- | --- |
| **Questions et réponses** | Un agent attend votre réponse, ou une mission a répondu |
| **Revues prêtes** | Une livraison ou une pull request attend votre décision |
| **Échecs** | Une exécution a échoué, s'est bloquée ou ne bouge plus |
| **Limites de dépense** | Une exécution s'est mise en pause à une limite de dépense ou à la limite d'usage du fournisseur |
| **Jobs terminés** | Un job s'est terminé pendant que vous étiez loin de l'application |

Vous pouvez aussi ajouter un son, masquer le **Badge du Dock** (le nombre d'éléments À traiter que vous n'avez pas vus) ou désactiver un projet. Les éléments d'un projet coupé restent visibles dans la liste À traiter.
