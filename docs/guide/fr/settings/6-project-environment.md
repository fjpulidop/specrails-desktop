# Donner aux exécutions l'environnement dont elles ont besoin {#project-environment}

Certains projets ont besoin d'identifiants ou de fichiers locaux pour compiler et tester, par exemple un jeton pour un registre de paquets privé. Les exécutions travaillent dans des copies séparées de votre code : dites donc à Specrails quoi transmettre. Ne committez jamais de secrets pour cela.

Tout ce qui figure sur cette page se trouve dans **Paramètres du projet**.

## Nommer les variables

Dans **Environnement ▸ Environnement des worktrees**, ajoutez les **noms** des variables dont vos exécutions ont besoin et choisissez **Enregistrer l'environnement**. Specrails n'enregistre que les noms. Au démarrage d'une exécution, il lit chaque valeur sur votre ordinateur. Une application ouverte depuis le Dock ou le Finder ne voit pas les variables de votre shell : Specrails regarde donc aussi dans votre shell de connexion. Gardez la vraie valeur dans le profil de votre shell.

| État | Que faire |
| --- | --- |
| **Héritée** | Rien : l'application a été démarrée avec elle |
| **Du shell de connexion** | Rien : Specrails l'a lue dans votre shell de connexion |
| **Non définie** | Ajoutez un `export` pour elle dans le profil de votre shell |
| **Délai du shell dépassé**, **Échec de lecture du shell** | Accélérez ou réparez le profil, ou lancez Specrails depuis un terminal |

Après avoir corrigé votre profil, choisissez **Vérifier à nouveau**. Une exécution dont un nom manque démarre quand même, et son log indique lequel. Les valeurs ne sont jamais affichées. Sous Windows, Specrails n'utilise que l'environnement avec lequel il a été démarré.

## Copier les fichiers .env dans les exécutions

Dans **Environnement ▸ Fichiers d'environnement dans les exécutions**, **Copier les fichiers .env de ce projet dans les exécutions** copie les fichiers `.env` ignorés de chaque dépôt dans chaque exécution. Les agents de ces exécutions peuvent les lire ; ils ne sont jamais commités ni montrés dans les revues. C'est désactivé par défaut.

## Choisir ce que les agents peuvent voir

**Environnement ▸ Environnement de l'agent** décide quelles variables les agents du projet reçoivent :

- **Hériter (par défaut)** : tout ce avec quoi Specrails a été démarré, plus les noms que vous avez ajoutés.
- **Minimal** : seulement l'essentiel, la connexion du fournisseur et les noms que vous avez ajoutés. Les identifiants cloud ou de base de données, par exemple, sont retenus.

Un changement s'applique aux agents démarrés ensuite. Si un outil cesse de fonctionner en Minimal, ajoutez le nom de sa variable.

## Faire passer le travail lourd à tour de rôle {#work-slots}

Quand plusieurs agents compilent ou lancent des suites de tests complètes en même temps, la machine ralentit pour tous. **Environnement ▸ Créneaux d'exécution** fait passer ce travail à tour de rôle. C'est désactivé tant que vous n'ajoutez pas de classe ; **Ajouter le préréglage heavy** ajoute un créneau partagé par tous les projets de cette machine.

Pour chaque classe, indiquez les **commandes** qui la prennent toujours (par nom d'exécutable) et, si vous voulez, des **lignes de commande** (`*` correspond à n'importe quel texte). Les agents, rails et boucles du projet les lancent alors avec `sr-slot run <classe> -- <commande>` : elle attend tant que tous les créneaux sont pris et affiche sa place dans la file. Le panneau **Ressources de l'app** montre qui tient chaque créneau et qui attend, et peut libérer un créneau bloqué. Il faut un Core qui prend en charge les créneaux ; d'ici là, rien ne change.

## Propriétés Gradle pour Android

Si vous testez une application Android sur un appareil, **Environnement ▸ Propriétés Gradle pour Test in Mobile Device** transmet un fichier de propriétés à la compilation :

- **Automatique (par défaut)** utilise `properties/<flavor>.properties` quand le projet en a un.
- **Un fichier** utilise toujours le fichier que vous choisissez.
- **Aucun** ne transmet rien.

## Choisir la branche

**Branche ▸ Branche d'intégration** est l'endroit d'où partent les rails et où vont leurs pull requests. Laissez-la vide pour utiliser la branche par défaut du dépôt. Avec plusieurs dépôts, définissez celle de chacun dans **Général ▸ Dépôts et dossiers**.

## Définir les vérifications

**Commandes de vérification** liste les commandes qui doivent passer après la fin du travail de l'agent, comme vos tests ; ce qui échoue retourne à l'agent. **Détecter les vérifications du projet** les remplit. Avec une liste vide, l'architecte propose des vérifications à chaque exécution. Voir aussi les [règles du projet](7-existing-projects.md).

## Guider l'agent

- **Instructions de l'agent** : comment l'agent doit réfléchir et travailler dans ce projet. Elles remplacent les instructions globales, écrites dans **Paramètres ▸ Fournisseurs d'IA ▸ Agent de mission**.
- **Général ▸ Pré-prompt de rail** : des instructions supplémentaires pour les seules exécutions Implement.
- **Sous-agents** : si les missions peuvent démarrer des assistants qui travaillent en parallèle. Chacun consomme ses propres tokens.
- **Budget ▸ Limite de revue** : combien de livraisons peuvent attendre votre revue avant que les nouvelles exécutions soient refusées.
