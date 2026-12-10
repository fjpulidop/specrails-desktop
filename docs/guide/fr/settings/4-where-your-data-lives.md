# Savoir quoi sauvegarder

Votre code et les enregistrements propres de Specrails vivent à des endroits différents. Git protège votre code. Il ne protège pas vos specs : sauvegardez donc les deux.

## Où se trouve chaque chose

| Quoi | Où | Dans Git ? |
| --- | --- | --- |
| Votre code | Les dossiers que vous avez ajoutés | Oui |
| Le registre écrit de ce que chaque changement doit faire (OpenSpec) | `openspec/` dans votre dépôt | Oui, quand vous le commitez |
| Votre backlog : chaque spec, avec son statut et ses labels | `~/.specrails/projects` | Non |
| Profils d'agents, agents personnalisés et historique des exécutions | `~/.specrails/projects` | Non |
| Missions et paramètres de l'application | `~/.specrails` | Non |

Specrails ne modifie pas votre `.gitignore` et ne laisse pas ses propres fichiers dans votre dépôt.

> **Supprimer `~/.specrails/projects` supprime vos specs et vos profils.** Git n'en a aucune copie.

## Faire une sauvegarde

1. Quittez Specrails, pour que rien ne soit en cours d'écriture.
2. Copiez tout le dossier `~/.specrails` dans un endroit sûr. **Paramètres ▸ À propos** indique l'emplacement exact de la base de données.

Pour restaurer, quittez Specrails et remettez le dossier en place. Gardez la copie d'origine jusqu'à ce que vous ayez vérifié vos projets. Ne supprimez pas le dossier pour corriger une erreur de démarrage : [signalez plutôt le problème](9-server-recovery-and-problem-reports.md).

## Avant de retirer un projet

Retirer un projet de Specrails ne supprime jamais votre code, mais **supprime les specs, les profils et l'historique du projet**. Ajouter de nouveau le dossier ne les ramène pas. Faites d'abord une sauvegarde si vous pouvez en avoir besoin.

## Récupérer de l'espace disque des worktrees conservés {#retained-worktrees}

Chaque exécution de rail travaille dans son propre worktree Git, une copie séparée de votre code. Quand l'exécution est réglée, Specrails supprime cette copie si rien ne serait perdu. Sinon, il la garde.

**Paramètres ▸ Stockage ▸ Worktrees d'exécution conservés sur le disque** les liste pour tous les projets, avec leur taille, depuis combien de temps ils sont inactifs et pourquoi ils ont été conservés :

1. Sélectionnez ceux marqués **Rien à perdre**, ou choisissez **Sélectionner tout ce qui n'a rien à perdre**.
2. Choisissez **Retirer**. Les branches sont conservées, sauf si vous choisissez aussi **Supprimer aussi les branches qui ne contiennent rien de nouveau**.

Vous ne pouvez pas sélectionner un worktree contenant des modifications non commitées, ou des fichiers qui n'existent que là.

**Fichiers conservés hors d'une PR**, au même endroit, liste les fichiers que Specrails n'a pas pu confirmer comme siens après une exécution. Il les met de côté au lieu de les supprimer. Regardez-les, puis supprimez ceux dont vous n'avez pas besoin.

## Trouver un paramètre

Appuyez sur **Cmd+K** (**Ctrl+K**) et tapez `/` pour chercher dans tous les paramètres. Voici ceux qu'aucune autre page n'explique :

- **Paramètres ▸ Fournisseurs d'IA ▸ Agent de mission** : vos propres instructions pour chaque mission, le droit des agents d'utiliser des dépôts GitHub publics, et l'endroit où ils les clonent.
- **Paramètres ▸ Fournisseurs d'IA ▸ Continuer les exécutions en échec** : si Specrails réessaie une fois de lui-même après un échec qu'il sait réparer.
- **Paramètres ▸ Fournisseurs d'IA ▸ Installations retenues** : les outils que vous laissez les exécutions installer sur votre ordinateur. Révoquez-en un pour qu'on vous le redemande.
- **Paramètres ▸ Fournisseurs d'IA ▸ Connecteurs dans les missions** : quels connecteurs de vos fournisseurs les missions peuvent utiliser.
- **Paramètres ▸ Code ▸ Éditeur** : l'éditeur qu'utilise **Ouvrir dans l'éditeur**.
- **Paramètres ▸ Webhooks** : envoyer un message à un outil comme Slack ou Zapier quand un job se termine ou échoue, ou qu'une limite quotidienne est dépassée. Ajoutez l'adresse, choisissez les événements et essayez avec **Envoyer un ping de test**. Avec un secret de signature, le destinataire peut vérifier qu'un message vient de vous.
