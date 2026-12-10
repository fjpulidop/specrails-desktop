# Ajouter des plugins {#plugins}

Les plugins relient Specrails à d'autres outils. Ouvrez **Plugins** dans la barre latérale gauche pour voir ceux que vous avez et ceux que vous pouvez ajouter. Ils sont tous fournis avec l'application.

## Le catalogue

| Plugin | Portée | Ce qu'il fait |
| --- | --- | --- |
| **Headroom AI** | Tout Specrails | Fait passer les requêtes Claude et Codex par un proxy local qui économise des tokens |
| **Tapflow** | Tout Specrails | Fait tourner des simulateurs iPhone et des émulateurs Android, pour que vous et les agents puissiez [tester des applications mobiles](7-mobile-app-testing.md) |
| **Jira** | Un projet | Garde les specs d'un projet synchronisées avec un [tableau Jira](3-jira-integration.md) |
| **Serena** | Un projet | Aide l'agent à s'orienter dans le code par symboles et références, pas seulement par texte |

Un plugin **Global** s'applique partout. Un plugin **Projet** n'affecte que les projets où vous le configurez.

Chaque carte a un seul bouton : **Installer**, **Gérer** une fois qu'il est là, ou **Examiner** quand quelque chose demande votre attention.

## Headroom AI

Appuyez sur **Installer** sur la carte. Ouvrez ensuite **Gérer** et activez-le pour Codex, Claude ou les deux ; rien ne passe par lui tant que vous ne l'avez pas fait. Le panneau montre les tokens économisés en entrée et en sortie. **Désactiver toutes les routes** l'éteint, et **Désinstaller Headroom** le supprime. Si vous aviez déjà installé Headroom vous-même, **Détacher Headroom** cesse de l'utiliser et laisse votre copie intacte.

## Serena

1. Appuyez sur **Installer** sur la carte et choisissez le projet. Il faut Claude ou Codex dans ce projet.
2. Choisissez le **Fournisseur d'IA**, puis vérifiez **Fichiers** (ce qui va changer dans le projet) et **Prérequis**. Serena a besoin de `uv`.
3. Appuyez sur **Installer**.

Les agents peuvent l'utiliser à la prochaine exécution ou au prochain tour de mission. S'il est installé mais ne fonctionne pas, une exécution l'ignore et continue.

La ligne **Statut** indique l'état de Serena dans ce projet : *installé*, *désactivé* (installé, mais éteint), *dégradé* (installé, mais ne fonctionne pas), *orphelin* (restes d'une installation interrompue) ou *non installé*. Pour l'éteindre ou le désinstaller, demandez à l'agent dans une mission de ce projet.

## Jira

Appuyez sur **Installer** sur la carte, choisissez le projet et suivez les étapes. Chaque projet se connecte à son propre tableau. Voir [Jira](3-jira-integration.md).
