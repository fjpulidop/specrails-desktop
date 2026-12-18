# Installer et connecter votre fournisseur

Installez Specrails, vérifiez ses prérequis et connectez-vous au fournisseur que vous comptez utiliser avant de demander à un agent de travailler.

## Choisir l'application

Téléchargez un installateur pour votre machine depuis la [page de téléchargement](https://specrails.dev/download), qui liste les installateurs publiés sur [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Les builds natifs ciblent macOS sur Apple Silicon (`.dmg`) et Windows sur x64 ou ARM64 (`.exe`). L'application native embarque le Node.js, le npm et le Git dont elle a besoin : sur une machine neuve, Specrails ne demande généralement rien d'autre.

La distribution npm sert Specrails dans un navigateur et nécessite Node.js 20.19+, Git et une CLI de fournisseur authentifiée :

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Ouvrez `http://127.0.0.1:4200`. Cela n'installe pas l'application native et n'active pas les fenêtres de mission natives séparées. Évitez d'exécuter les deux distributions sur le même port.

Dans les deux cas, Desktop est le seul logiciel Specrails que vous installez. L'application native inclut Specrails Core, son moteur ; la distribution npm télécharge elle-même la version de Core correspondante lorsqu'elle prépare un projet.

## Terminer la configuration

Installez au moins un fournisseur pris en charge avec sa propre CLI, comme Claude Code ou Codex CLI, et connectez-vous. Vous pouvez aussi connecter un [moteur local](../integrations/1-ai-providers.md) à la place. Specrails détecte les CLI installées ; si un outil requis manque, **Plus d'infos** affiche les commandes d'installation pour votre système d'exploitation, et vous pouvez vérifier à nouveau sans redémarrer.

Il n'y a aucun compte à créer. Specrails s'ouvre sur Mission, et une courte visite guidée vous présente l'application avec de petites cartes. Sa première carte vous permet de choisir la langue et un thème clair ou sombre ; **Passer la visite** y met fin à tout moment. Quand vous ajoutez un projet, Desktop utilise Core pour préparer les fichiers de workflow de votre projet : il n'y a ni paquet Core séparé à installer ni commande à lancer, et Core n'inclut pas d'abonnement à un modèle.

Si vous venez de Claude Code ou de Codex, tout commence de la même façon : un chat avec votre dépôt. La deuxième carte dit ce que Specrails ajoute autour (travail isolé en parallèle, travail qui avance la nuit, votre téléphone, livraison en pull request) ; **Suivant** continue. Le Tableau, les specs, les rails, Intent et les loops apparaissent quand ils deviennent utiles, chacun avec une note d'une ligne la première fois que vous le rencontrez. Voir le [glossaire](9-glossary.md), ou choisissez **Tout afficher** en bas de la barre latérale pour tout voir tout de suite.

Si la configuration signale un runtime manquant ou une mise à jour en attente, résolvez cet état dans Desktop avant de lancer des implémentations. **Paramètres ▸ Mises à jour ▸ Specrails Core** affiche la version de Core utilisée et propose **Terminer la mise à jour** après une mise à jour interrompue ; n'essayez pas d'installer Core à la main. Conservez l'erreur signalée : une vue vide ne prouve pas que vos projets ont été supprimés.

Ensuite : [essayez le projet exemple](3-try-the-sample-project.md) ou [ajoutez votre projet](4-adding-your-first-project.md).
