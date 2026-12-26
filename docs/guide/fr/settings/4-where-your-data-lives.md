# Savoir quoi sauvegarder

Votre code et les relevés propres à Specrails vivent à des endroits différents. Git protège votre code. Il ne protège pas vos Specs, sauvegardez donc les deux.

## Où se trouve chaque chose

| Quoi | Où | Dans Git ? |
| --- | --- | --- |
| Votre code | Les dossiers que vous avez ajoutés | Oui |
| Le travail sur une Spec | Sa branche, et sa copie de travail pendant la construction | Oui, une fois livré |
| Vos Specs : chacune avec ses critères, décisions, preuves et revues | `~/.specrails/projects/<project>/specs` | Non |
| Missions et paramètres de l'app | `~/.specrails` | Non |
| Une copie des projets d'un [profil dans le cloud](../cloud/1-profiles.md) | Specrails Cloud, chiffrée | Non |

Specrails ne modifie pas votre `.gitignore` et ne laisse pas ses propres fichiers dans votre dépôt.

> **Supprimer `~/.specrails/projects` supprime vos Specs.** Git n'en a aucune copie.

## Faire une sauvegarde

1. Quittez Specrails, pour que rien ne soit en cours d'écriture.
2. Copiez tout le dossier `~/.specrails` en lieu sûr. **Paramètres ▸ À propos** montre l'emplacement exact de la base de données.

Si vous avez des [profils dans le cloud](../cloud/1-profiles.md), cette copie contient aussi leurs clés : gardez-la là où personne d'autre ne peut la lire.

Pour restaurer, quittez Specrails et remettez le dossier en place. Gardez la copie d'origine jusqu'à avoir vérifié vos projets. Ne supprimez pas le dossier pour corriger une erreur de démarrage : [signalez le problème](9-server-recovery-and-problem-reports.md) à la place.

Un [profil dans le cloud](../cloud/1-profiles.md) n'est pas une sauvegarde : ce que vous supprimez sur un ordinateur est supprimé sur tous.

## Avant de retirer un projet

Retirer un projet de Specrails ne supprime jamais votre code, mais cela **supprime les Specs et l'historique du projet**. Ajouter de nouveau le dossier ne les fait pas revenir. Faites d'abord une sauvegarde si vous risquez d'en avoir besoin.

Si le projet est dans un profil dans le cloud, le cloud garde ses Specs et ses missions : vous pouvez [l'ouvrir ici de nouveau](../cloud/2-several-computers.md#open-projects).

## Espace disque

Les copies de travail d'une Spec sont retirées du disque d'elles-mêmes un jour après sa fermeture ou son abandon, sans rien perdre. Voir [copies de travail et ports](../building/5-checkouts-and-ports.md).

## Trouver un paramètre

Appuyez sur **Cmd+K** (**Ctrl+K**) et tapez `/` pour chercher dans tous les paramètres. Voici ceux qu'aucune autre page n'explique :

- **Paramètres ▸ Fournisseurs d'IA ▸ Agent de mission** : vos propres instructions pour chaque mission, si les agents peuvent utiliser des dépôts GitHub publics, et où ils les clonent.
- **Paramètres ▸ Fournisseurs d'IA ▸ Connecteurs dans les missions** : quels connecteurs de vos fournisseurs les missions peuvent utiliser.
- **Paramètres ▸ Webhooks** : prévenir d'autres outils quand une Spec change d'état. Voir [webhooks](../integrations/6-webhooks.md).
