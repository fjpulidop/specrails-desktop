# Explorer votre code {#code-explorer}

**Code** vous permet de lire les fichiers de votre projet et de voir ce que Specrails y a modifié, et pourquoi. C'est en lecture seule : pour modifier un fichier, utilisez votre éditeur ou demandez à l'agent. **Copier le chemin du fichier** copie l'emplacement du fichier. Le volet **Fichiers** d'une mission fonctionne de la même façon.

## S'y retrouver

Le côté gauche propose trois vues :

- **Fichiers** : l'arborescence. **Touchés par l'IA** n'affiche que les fichiers modifiés par Specrails ; **Tous les fichiers** affiche tout.
- **Rechercher** : trouve des fichiers par nom (**Noms de fichiers**) ou par texte à l'intérieur (**Contenu**), dans un dépôt ou dans tous.
- **Activité** : les changements faits par chaque exécution, regroupés par dépôt et par exécution. Elle inclut le travail pas encore fusionné.

Dans un projet à plusieurs dépôts, vérifiez dans lequel vous êtes : le même chemin peut exister dans deux.

## Comprendre un fichier

Un résumé en langage clair apparaît au-dessus du code. **Générer le résumé** l'écrit, et **Régénérer le résumé** le met à jour. Une marque **Obsolète** signifie que le fichier a changé après l'écriture du résumé.

Sous le code, **Histoire de construction** liste chaque spec qui a construit le fichier. **Expliquer ce changement** rédige une courte explication de l'une d'elles.

Les résumés et les explications utilisent l'IA. **Paramètres ▸ Code** règle leur langue et un **Budget mensuel (USD)**.

## Suivre une spec

Cela marche aussi dans l'autre sens : ouvrez une spec pour voir les fichiers qu'elle a touchés. Chaque changement enregistré montre ce que cette exécution a fait, et peut donc différer du fichier tel qu'il est aujourd'hui. Voir [les détails de l'exécution](../pipeline/2-the-job-detail-view.md) pour le reste.
