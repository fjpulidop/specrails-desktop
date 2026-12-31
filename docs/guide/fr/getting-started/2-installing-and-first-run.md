# Installer et connecter votre fournisseur

Installez Specrails, vérifiez ses prérequis et connectez-vous au fournisseur que vous comptez utiliser avant de demander à un agent de travailler.

## Choisir l'application

Téléchargez un installateur pour votre machine depuis la [page de téléchargement](https://specrails.dev/download), qui liste les installateurs publiés sur [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Les builds natifs ciblent macOS sur Apple Silicon (`.dmg`) et Windows sur x64 ou ARM64 (`.exe`). L'application native embarque le Node.js, le npm et le Git dont elle a besoin : sur une machine neuve, Specrails ne demande généralement rien d'autre.

La distribution npm sert Specrails dans un navigateur et nécessite Node.js 20.19+, Git et une CLI de fournisseur authentifiée :

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Ouvrez `http://127.0.0.1:4200`. Cela n'installe pas l'application native et n'active pas les fenêtres de mission séparées. Évitez de lancer les deux distributions sur le même port.

Dans les deux cas, Desktop est le seul logiciel Specrails que vous installez. Specrails Core, son moteur, est fourni avec.

## Terminer la configuration

Installez au moins un fournisseur pris en charge avec sa propre CLI et connectez-vous : Claude Code, Codex, Gemini ou Kimi. Vous pouvez aussi connecter un [moteur local](../integrations/1-ai-providers.md) à la place. Specrails détecte les CLI installées ; si un outil requis manque, **Plus d'infos** affiche les commandes d'installation pour votre système d'exploitation, et vous pouvez vérifier à nouveau sans redémarrer.

Il n'y a aucun compte à créer. Specrails s'ouvre dans Mission, et une courte visite guidée vous fait découvrir l'application avec de petites cartes. Sa première carte vous permet de choisir la langue et un aspect clair ou sombre ; **Passer la visite** y met fin à tout moment.

Si vos projets sont déjà dans un profil dans le cloud sur un autre ordinateur, [ajoutez-y celui-ci](../cloud/1-profiles.md#second-computer).

Si vous venez de Claude Code ou de Codex, tout commence de la même façon : un chat avec votre dépôt. Le Tableau, les Specs et les rails apparaissent quand ils deviennent utiles, chacun avec une note d'une ligne la première fois que vous le rencontrez. Voir le [glossaire](8-glossary.md), ou choisissez **Tout afficher** en bas de la barre latérale pour tout voir dès maintenant.

Si la configuration signale un runtime manquant ou une mise à jour en attente, réglez-le dans Desktop avant de construire quoi que ce soit. **Paramètres ▸ Mises à jour ▸ Specrails Core** indique la version de Core utilisée et propose **Terminer la mise à jour** après une mise à jour interrompue ; n'essayez pas d'installer Core à la main. Gardez l'erreur signalée : une vue vide ne prouve pas que vos projets ont été supprimés.

Ensuite : [essayer le projet exemple](3-try-the-sample-project.md) ou [ajouter votre projet](4-adding-your-first-project.md).
