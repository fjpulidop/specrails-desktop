# Diagnostiquer un problème avec des preuves {#telemetry}

Un bon rapport de problème identifie la version de l'application, l'opération concernée et l'échec observable sans exposer de données de projet sans rapport.

## Relever l'état pertinent

Notez votre système d'exploitation, la version de Specrails, le fournisseur d'IA, l'exécution ou la mission, l'étape qui a échoué et l'erreur exacte. Si l'application semble vide, regardez d'abord la barre d'état : elle a peut-être seulement perdu son serveur local, et vos données sont toujours là.

Pour les problèmes de livraison, identifiez le dépôt, la branche et l'action. Conservez les modifications locales et les worktrees jusqu'à ce que l'échec soit compris. Pour les problèmes de navigateur, dites si vous utilisiez l'application native ou la version navigateur.

## Enregistrer un rapport de problème

**Signaler un problème** enregistre un ZIP sur votre ordinateur ; rien n'est envoyé. Ouvrez-le depuis **Paramètres ▸ À propos**, depuis la bannière après l'arrêt du serveur, ou en tapant *signaler un problème* dans la palette de commandes. Avant l'enregistrement, la fenêtre liste chaque fichier et en montre le contenu : versions et système d'exploitation, paramètres de l'application sans secrets, logs du serveur, arrêts inattendus et moments où l'application ne répondait plus. Les jetons, clés, mots de passe et identifiants présents dans des URL sont masqués et votre dossier personnel apparaît sous la forme `~`, mais lisez les fichiers avant de les partager : un nom de projet ou de fichier peut quand même y figurer.

## Si le serveur local s'arrête

Specrails le redémarre tout seul et vous dit pourquoi il s'est arrêté. Voir [si le serveur local s'arrête](9-server-recovery-and-problem-reports.md).

## Partager un rapport limité

Retirez les identifiants, les jetons de session et le code source sans rapport des logs ou des captures d'écran. Envoyez les étapes qui reproduisent le problème, et ce que vous attendiez, via le [suivi des tickets](https://github.com/fjpulidop/specrails-desktop/issues) du projet.

## Télémétrie du pipeline

La télémétrie du pipeline enregistre localement les traces, métriques et logs des jobs de pipeline mis en file, au format standard OpenTelemetry. Elle est activée par défaut pour les projets sans choix enregistré ; désactivez-la dans **Paramètres du projet ▸ Télémétrie ▸ Télémétrie du pipeline**. Quand un job a de la télémétrie, le bouton **Exporter le diagnostic** sur la page du job télécharge un ZIP avec les métadonnées du job, les signaux, le log et un résumé lisible. Les exécutions de loops et les missions ne sont pas enregistrées. Rien n'est envoyé nulle part.

La même section contient **Journal des actions des agents** : un log de ce que les agents ont lu, écrit et exécuté dans ce projet. Choisissez combien de jours le conserver ; vous pouvez l'exporter depuis un job ou depuis la revue. Le contenu des fichiers et les valeurs d'environnement ne sont jamais stockés.

## Preuve d'achèvement

Chaque exécution de loop garde son propre résultat, avec ou sans télémétrie. Il montre séparément si l'exécution s'est terminée, si le travail a été accepté et ce qui a été livré. Voir comment [lire le résultat de l'implémentation](../pipeline/2-the-job-detail-view.md).
