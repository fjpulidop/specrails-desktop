# Si le serveur local s'arrête {#server-recovery}

Specrails fait tourner un petit serveur sur votre ordinateur qui fait vivre vos projets, missions, Specs et terminaux. L'application de bureau le surveille et le relance s'il s'arrête.

## Ce qui se passe quand le serveur s'arrête

- **Specrails le redémarre pour vous.** Le serveur revient à la même adresse et les fenêtres ouvertes se reconnectent d'elles-mêmes ; la barre d'état affiche **Reconnexion…** pendant quelques secondes.
- **Une bannière explique ce qui s'est passé** : quand le serveur s'est arrêté et pourquoi (un code de sortie ou un signal). Un tour de mission en cours à ce moment-là a pu être interrompu : vérifiez-le et renvoyez si besoin. Les Specs construites seules reprennent d'elles-mêmes.
- **Trois redémarrages par minute au plus.** Si le serveur continue de s'arrêter, Specrails cesse de le redémarrer pour ne pas masquer un problème, et affiche une boîte de dialogue, en anglais. Choisissez **Try again** pour le démarrer maintenant, ou quittez et rouvrez Specrails. Vos projets enregistrés restent sur le disque.
- **Le démarrage suivant l'explique aussi.** Si Specrails a été fermé pendant que le serveur était arrêté, la bannière apparaît à la prochaine ouverture.

Choisissez **Ignorer** sur la bannière une fois que vous l'avez lue ; elle ne réapparaîtra pas pour ces arrêts.

## Signaler un problème {#report-a-problem}

**Signaler un problème** enregistre sur votre ordinateur un ZIP qui aide quelqu'un à comprendre ce qui n'a pas marché. Rien n'est envoyé : vous décidez de le partager ou non, et avec qui.

Ouvrez-le depuis :

- **Signaler un problème** sur la bannière,
- **Paramètres ▸ À propos ▸ Signaler un problème**,
- la palette de commandes (**⌘K**), en tapant *signaler un problème*.

Avant l'enregistrement, la fenêtre liste chaque fichier du rapport et montre son contenu. Le ZIP contient exactement ce que vous voyez :

| Fichier | Contenu |
| --- | --- |
| `README.txt` | Ce qu'est le rapport et ce que contient chaque fichier |
| `system.json` | Versions de l'app et de Core, système d'exploitation, mémoire |
| `settings.json` | Paramètres de l'app, sans jetons, clés, mots de passe, valeurs d'environnement ni en-têtes |
| `server.log` | Sortie du serveur en cours depuis son démarrage |
| `sidecar-stderr.log` | Sortie d'erreur récente du serveur, y compris des exécutions précédentes qui se sont arrêtées (application de bureau) |
| `desktop.log` | Quand le serveur a démarré, s'est arrêté et a été redémarré (application de bureau) |
| `crashes.json` | Chaque arrêt inattendu, avec ses dernières lignes d'erreur |
| `stalls.json` | Les moments où le serveur ne répondait pas |

Les jetons, clés d'API, mots de passe, clés privées et identifiants dans les URL sont remplacés par `***` ou `[REDACTED]`, et votre dossier personnel apparaît comme `~`. Lisez quand même les fichiers avant de les partager : un nom de projet ou de fichier que vous considérez comme privé peut encore y figurer.

## Réactivité {#responsiveness}

La fenêtre **Ressources de l'app** de la barre d'état montre aussi la **Réactivité** : combien de ralentissements il y a eu (des moments de 200 ms ou plus où l'app ne pouvait pas répondre), le plus long et quand le dernier a eu lieu. Des ralentissements longs et fréquents méritent un rapport de problème, qui inclut le détail technique.
