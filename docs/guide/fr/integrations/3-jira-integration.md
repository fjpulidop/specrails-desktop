# Garder Jira lié au projet

L'intégration Jira relie les specs d'un projet aux tickets d'un projet Jira et garde leurs statuts synchronisés pendant l'exécution du travail. Un projet à plusieurs dépôts n'a qu'une seule connexion Jira.

## Configurer la correspondance

Ouvrez **Plugins**, choisissez **Installer** sur la carte Jira (**Gérer** si un autre projet l'utilise déjà) et sélectionnez le projet. L'assistant comporte quatre étapes : connecter votre compte (l'URL Jira plus l'e-mail du compte et un jeton d'API pour Jira Cloud, ou un jeton d'accès personnel pour Jira Data Center), choisir le projet Jira, faire correspondre les statuts (facultatif ; sinon ils sont associés par catégorie) et **Connecter**. Le jeton est stocké chiffré sur votre ordinateur.

Vérifiez les specs importées avant de lancer du travail. Ne copiez pas un ticket Jira juste pour changer un autre dépôt : une spec peut en cibler plusieurs. Un projet se synchronise avec un seul projet Jira ; des projets différents peuvent en utiliser des différents.

## Suivre la synchronisation

Lancer un rail fait passer le ticket lié en cours. Une exécution réussie le fait passer à votre statut de revue, et il n'arrive à terminé que lorsque la pull request de la livraison est fusionnée ou que vous acceptez le résultat local ; une exécution échouée le renvoie à faire, avec un commentaire qui inclut le résultat, l'identifiant de l'exécution, le coût et la durée. Specrails interroge Jira pour les changements faits sur le tableau : ils apparaissent donc dans l'intervalle d'interrogation, pas instantanément. Une spec créée dans un [Intent](../missions/6-intent-mode.md) n'arrive dans Jira que lorsque sa livraison arrive en revue.

Les specs qui viennent de Jira affichent leur clé sur la carte, avec **Ouvrir dans Jira**. Pour gérer la connexion, ouvrez **Plugins**, choisissez **Gérer** sur la carte Jira et sélectionnez le projet. Vous y trouvez **Synchroniser maintenant**, l'interrupteur **Synchronisation activée**, la liste **Mises à jour Jira en attente** avec **Réessayer**, et **Déconnecter**. Déconnecter arrête la synchronisation et garde les specs sur votre tableau.

Abandonner une spec la supprime normalement. Pour déplacer son ticket Jira vers un statut à la place, choisissez-en un dans **À l'abandon, déplacer le ticket vers**.

## Quand une mise à jour échoue

Une exécution terminée ne prouve pas que Jira a accepté le changement. Specrails réessaie chaque mise à jour, et une mise à jour qui échoue en continu apparaît dans votre liste À traiter au lieu d'être perdue. Vérifiez que Jira autorise ce changement de statut, puis appuyez sur **Réessayer**. Si c'est écrit **Jira déconnecté**, votre jeton a expiré : appuyez sur **Se reconnecter**.
