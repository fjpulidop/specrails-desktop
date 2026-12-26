# Donner aux agents l'environnement dont ils ont besoin {#project-environment}

Certains projets ont besoin d'identifiants ou de fichiers locaux pour compiler et tester, par exemple un jeton pour un registre de paquets privé. Une Spec est construite dans une copie séparée de votre code, alors dites à Specrails quoi transmettre. Ne committez jamais de secrets pour cela.

Tout ce qui figure sur cette page se trouve dans **Paramètres du projet**.

## Nommer les variables

Dans **Environnement ▸ Variables d’environnement dans les copies des Specs**, ajoutez les **noms** des variables dont les agents ont besoin et choisissez **Enregistrer l'environnement**. Specrails n'enregistre que les noms. Quand un agent démarre, il lit chaque valeur sur votre ordinateur. Une app ouverte depuis le Dock ou le Finder ne voit pas les variables de votre shell, Specrails regarde donc aussi dans votre shell de connexion. Gardez la vraie valeur dans votre profil de shell.

| Statut | Que faire |
| --- | --- |
| **Héritée** | Rien : l'app a été lancée avec elle |
| **Du shell de connexion** | Rien : Specrails l'a lue dans votre shell de connexion |
| **Non définie** | Ajoutez un `export` pour elle dans votre profil de shell |
| **Délai du shell dépassé**, **Échec de lecture du shell** | Accélérez ou corrigez le profil, ou lancez Specrails depuis un terminal |

Après avoir corrigé votre profil, choisissez **Vérifier à nouveau**. Les valeurs ne sont jamais affichées. Sous Windows, Specrails n'utilise que l'environnement avec lequel il a été lancé.

## Fichiers .env dans les copies des Specs

Dans **Environnement ▸ Fichiers d’environnement dans les copies des Specs**, **Copier les fichiers .env de ce projet dans les copies des Specs** copie les fichiers `.env` ignorés de chaque dépôt dans la copie de chaque Spec. Les agents qui y travaillent peuvent les lire ; ils ne sont jamais committés ni montrés dans une revue. C'est désactivé par défaut.

## Choisir ce que les agents peuvent voir

**Environnement ▸ Environnement de l'agent** décide des variables que reçoivent les agents du projet :

- **Hériter (par défaut)** : tout ce avec quoi Specrails a été lancé, plus les noms que vous avez ajoutés.
- **Minimal** : seulement l'essentiel, la connexion du fournisseur et les noms que vous avez ajoutés. Les identifiants cloud ou de base de données, par exemple, sont retenus.

Un changement s'applique aux agents démarrés ensuite. Si un outil cesse de fonctionner en Minimal, ajoutez le nom de sa variable.

## Faire passer le travail lourd à tour de rôle {#work-slots}

Quand plusieurs agents construisent ou lancent des suites de tests complètes en même temps, la machine ralentit pour tous. **Environnement ▸ Créneaux d'exécution** fait passer ce travail à tour de rôle. C'est inactif tant que vous n'ajoutez pas de classe ; **Ajouter le préréglage heavy** ajoute un créneau partagé par tous les projets de cette machine.

Pour chaque classe, listez les **Commandes** qui la prennent toujours (par nom d'exécutable) et, si vous voulez, des **Lignes de commande** (`*` correspond à n'importe quel texte). Les agents du projet les lancent alors sous la forme `sr-slot run <class> -- <command>` : la commande attend tant que tous les créneaux sont pris et affiche sa place dans la file. Le panneau **Ressources de l'app** montre qui tient chaque créneau et qui attend, et peut libérer un créneau bloqué.

## Choisir la branche

**Branche ▸ Branche d'intégration** est l'endroit d'où part la branche d'une Spec et où va sa pull request. Laissez-la vide pour utiliser la branche par défaut du dépôt. Avec plusieurs dépôts, définissez celle de chacun dans **Général ▸ Dépôts et dossiers**.

## Guider l'agent

- **Instructions de l'agent** : comment l'agent doit réfléchir et travailler dans ce projet. Elles remplacent celles de l'app, écrites dans **Paramètres ▸ Fournisseurs d'IA ▸ Agent de mission**. Le `CLAUDE.md` ou `AGENTS.md` du projet est aussi respecté.
- **Commandes de vérification** : les vérifications qui contrôlent une Spec. Voir [les vérifications et les règles de votre projet](7-existing-projects.md).
- **Sous-agents** : si les agents peuvent lancer des aides qui travaillent en parallèle. Chacun utilise ses propres tokens.
- **Limites de dépense** : les limites quotidienne, hebdomadaire et mensuelle du projet. Voir [limites de dépense](../insights/1-spend-and-limits.md#daily-budget).
- **Règles ▸ Règles d'un rail** : les règles avec lesquelles démarre chaque nouvelle Spec du projet. Voir [règles et limites](../building/2-rules-and-limits.md).
