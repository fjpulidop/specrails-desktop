# Diagnostiquer un problème avec des preuves {#telemetry}

Un rapport de problème utile identifie la version de l'application, l'opération concernée et la défaillance observable, sans exposer de données de projet sans rapport.

## Relever l'état pertinent

Notez votre système d'exploitation, la version de Specrails, le fournisseur d'IA, la mission ou la Spec, l'étape qui a échoué et l'erreur exacte. Si l'app semble vide, regardez d'abord la barre d'état : elle a peut-être seulement perdu son serveur local, et vos données sont toujours là.

Pour une Spec, notez son numéro, son état et ce que dit son panneau sous **Dernière vérification** et **Ce qu'a fait le superviseur**. Gardez son checkout et sa branche jusqu'à ce que la défaillance soit comprise. Pour les problèmes de navigateur, précisez si vous utilisiez l'app native ou la version navigateur.

## Enregistrer un rapport de problème

**Signaler un problème** enregistre un ZIP sur votre ordinateur ; rien n'est envoyé. Ouvrez-le depuis **Paramètres ▸ À propos**, depuis la bannière après un arrêt du serveur, ou en tapant *signaler un problème* dans la palette de commandes. Avant l'enregistrement, la fenêtre liste chaque fichier et montre son contenu. Voir [si le serveur local s'arrête](9-server-recovery-and-problem-reports.md#report-a-problem).

## Audit des actions des agents

**Paramètres du projet ▸ Audit des agents ▸ Journal des actions des agents** garde un journal de ce que les agents ont lu, écrit, exécuté, appelé via MCP ou récupéré dans ce projet, y compris chaque action que la [politique de sécurité des agents](../building/6-agent-safety-policy.md) a bloquée. Choisissez combien de jours le garder. Le contenu des fichiers et les valeurs d'environnement ne sont jamais stockés. Rien n'est envoyé nulle part.

## Partager un rapport limité

Retirez les identifiants, les jetons de session et le code source sans rapport des journaux ou des captures d'écran. Envoyez les étapes qui reproduisent le problème, et ce que vous attendiez, via le [suivi des problèmes](https://github.com/fjpulidop/specrails-desktop/issues) du projet.
