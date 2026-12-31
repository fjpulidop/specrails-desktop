# Processus en arrière-plan

Quand un agent lance quelque chose qui continue de tourner, comme le serveur de votre app, Specrails le suit : vous pouvez lire sa sortie, ouvrir l'app et l'arrêter.

## Voir ce qui tourne

Cliquez sur **Processus** à côté de la zone de message d'une mission. La liste montre ce qui tourne maintenant et ce qui a tourné avant. Cliquez sur un processus pour voir ses journaux ; vous pouvez y chercher, mettre l'affichage en pause, et copier ou télécharger ce qui est affiché.

Si le processus sert votre app, **Adresses de l'app** contient le lien pour cet ordinateur et, quand l'agent l'a exposé, celui pour **Votre réseau**, pour l'ouvrir sur votre téléphone.

La copie de chaque Spec a son propre bloc de ports, si bien que deux Specs construites en même temps peuvent chacune faire tourner leur app sans collision. Voir [copies de travail et ports](../building/5-checkouts-and-ports.md#ports).

Specrails garde l'historique jusqu'à 30 jours, et pas sans limite : la sortie la plus ancienne part en premier. Supprimer une mission ou un projet supprime aussi son historique.

## Arrêter un processus

Appuyez sur **Arrêter le processus**. Si cela échoue, réessayez. Quand une Spec est fermée ou abandonnée, les processus que sa construction a laissés en marche sont arrêtés.

**Déconnecté** signifie que Specrails a redémarré et ne surveille plus ce processus. Il tourne peut-être encore, vérifiez donc vous-même ; Specrails ne l'arrêtera pas à votre place.

## Voir ce que l'app utilise

Pendant que du travail tourne, la barre d'état affiche **Ressources de l'app**. Cliquez dessus pour voir le processeur et la mémoire de tout ce que Specrails a lancé.

## Garder l'ordinateur éveillé

Un ordinateur en veille arrête les agents. Dans l'application de bureau, activez **Garder l'ordinateur éveillé** dans **Ressources de l'app**, ou trouvez-le dans la palette de commandes (**Cmd+K**, ou **Ctrl+K** sous Windows et Linux). L'écran peut quand même s'éteindre. Une tasse dans la barre d'état indique que c'est activé ; cliquez dessus pour autoriser à nouveau la veille.
