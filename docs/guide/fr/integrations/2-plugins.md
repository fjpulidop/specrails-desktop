# Ajouter des plugins {#plugins}

Les plugins relient Specrails à d'autres outils. Ouvrez **Plugins** dans la barre latérale gauche pour voir ceux que vous avez et ceux que vous pouvez ajouter. Ils sont tous fournis avec l'app.

## Le catalogue

| Plugin | Portée | Ce qu'il fait |
| --- | --- | --- |
| **Headroom AI** | Tout Specrails | Fait passer les requêtes de Claude et de Codex par un proxy local qui économise des tokens |
| **Tapflow** | Tout Specrails | Fait tourner des simulateurs iPhone et des émulateurs Android, pour que les agents testent les apps mobiles qu'ils construisent |
| **Jira** | Un projet | Garde les Specs d'un projet synchronisées avec un [tableau Jira](3-jira-integration.md) |
| **Serena** | Un projet | Aide l'agent à se repérer dans le code par symboles et références, pas seulement par texte |

Un plugin **Global** s'applique partout. Un plugin **Projet** n'affecte que les projets où vous le configurez.

Chaque carte a un seul bouton : **Installer**, **Gérer** une fois qu'il est là, ou **Examiner** quand quelque chose demande votre attention.

## Headroom AI

Appuyez sur **Installer** sur la carte. Ouvrez ensuite **Gérer** et activez-le pour Codex, Claude ou les deux ; rien ne passe par lui tant que vous ne l'avez pas fait. Le panneau montre les tokens économisés en entrée et en sortie. **Désactiver toutes les routes** le désactive, et **Désinstaller Headroom** le supprime. Si vous aviez déjà installé Headroom vous-même, **Détacher Headroom** cesse de l'utiliser et laisse votre copie tranquille.

## Tapflow

Tapflow diffuse le Simulateur iOS et les émulateurs Android dans Specrails. Avec lui activé, un agent qui construit une Spec peut lancer l'app qu'il construit et ses propres tests sur un appareil. **Installer** lance l'installation de Tapflow, qui peut demander votre mot de passe et installer le SDK Android. Ensuite, **Activer Tapflow** pendant que vous testez et **Désactiver Tapflow** après ; les appareils démarrent quand il le faut. Il nécessite macOS sur Apple Silicon.

## Serena

1. Appuyez sur **Installer** sur la carte et choisissez le projet. Il faut Claude ou Codex dans ce projet.
2. Choisissez le **Fournisseur d'IA**, puis vérifiez **Fichiers** (ce qui va changer dans le projet) et **Prérequis**. Serena a besoin de `uv`.
3. Appuyez sur **Installer**.

Les agents peuvent l'utiliser au tour suivant de la mission. S'il est installé mais ne fonctionne pas, l'agent continue sans lui.

La ligne **Statut** indique l'état de Serena dans ce projet : *installé*, *désactivé* (installé, mais éteint), *dégradé* (installé, mais ne fonctionne pas), *orphelin* (restes d'une installation interrompue) ou *non installé*. Pour le désactiver ou le désinstaller, demandez-le à l'agent dans une mission de ce projet.

## Jira

Appuyez sur **Installer** sur la carte, choisissez le projet et suivez les étapes. Chaque projet se connecte à son propre tableau. Voir [Jira](3-jira-integration.md).
