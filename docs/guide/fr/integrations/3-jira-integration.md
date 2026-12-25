# Garder Jira lié au projet

L'intégration Jira relie les Specs d'un projet aux tickets d'un projet Jira. Chaque ticket Jira suit sa Spec pendant sa construction. Un projet à plusieurs dépôts n'a toujours qu'une connexion Jira.

## Configurer la correspondance

Ouvrez **Plugins**, choisissez **Installer** sur la carte Jira (**Gérer** si un autre projet l'utilise déjà) et choisissez le projet. L'assistant a quatre étapes : connecter votre compte (l'URL Jira plus l'e-mail d'un compte et un jeton d'API pour Jira Cloud, ou un jeton d'accès personnel pour Jira Data Center), choisir le projet Jira, faire correspondre les statuts (facultatif ; sinon ils sont associés par catégorie) et **Connecter**. Le jeton est stocké chiffré sur votre ordinateur.

Un projet se synchronise avec un seul projet Jira ; des projets différents peuvent en utiliser des différents. Les tickets Jira s'affichent sur le Tableau avec leur clé et **Ouvrir dans Jira**.

## Le ticket Jira suit la Spec

| La Spec | Son ticket Jira |
| --- | --- |
| Un Intent est enregistré comme Spec | Un nouveau ticket est créé |
| Commence à être construite, en direct ou seule | Passe en cours |
| Est livrée | Passe à votre statut de revue, avec un commentaire qui renvoie à la pull request |
| Est fermée | Passe à terminé, avec la pull request |
| Est abandonnée | Passe au statut défini dans **À l'abandon, déplacer le ticket vers**, ou revient au backlog |
| Est enregistrée à nouveau (restaurée, ou sa livraison reprise) | Revient au backlog |

Un Intent encore en cours de définition n'est jamais envoyé à Jira, et une Spec arrêtée reste en cours. Specrails interroge aussi Jira pour les changements faits sur le tableau, ils apparaissent donc dans l'intervalle d'interrogation plutôt qu'instantanément.

Pour gérer la connexion, ouvrez **Plugins**, choisissez **Gérer** sur la carte Jira et choisissez le projet. Vous y trouvez **Synchroniser maintenant**, l'interrupteur **Synchronisation activée**, la liste **Mises à jour Jira en attente** avec **Réessayer**, et **Déconnecter**. Se déconnecter arrête la synchronisation et garde les Specs sur votre tableau.

## Quand une mise à jour échoue

Specrails réessaie chaque mise à jour, et celle qui continue d'échouer apparaît dans la liste [À traiter](../getting-started/7-the-inbox.md) sous **Échec de la synchronisation Jira** au lieu d'être perdue. Vérifiez que Jira autorise ce changement de statut, puis appuyez sur **Réessayer**. Si des mises à jour restent dans **Mises à jour Jira en attente**, votre jeton a peut-être expiré : appuyez sur **Déconnecter**, puis connectez de nouveau le projet avec un nouveau jeton.
