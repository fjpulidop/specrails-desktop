# Voir ce que vous dépensez

Les statistiques montrent où va votre dépense d'IA et vous permettent de la limiter.

## Lire la page Statistiques

La page **Statistiques** d'un projet compte chaque appel d'IA de ce projet : la construction des Specs (l'agent, Auto Check et le relecteur), les missions rattachées au projet et les explications de code. Les missions sans projet rattaché ne sont comptées que dans la vue de tous les projets.

De haut en bas, vous trouvez :

- **Dépenses** : le total de la période, comparé à la précédente.
- **Où est passé l'argent** et **Chronologie quotidienne**.
- **Par fournisseur** et **Modèles**.
- **Limites de dépense**.
- **Top Specs** : les plus coûteuses.
- **Toutes les invocations** : chaque appel d'IA, un par ligne.

Filtrez par période, catégorie et moteur en haut. Le menu d'export télécharge un résumé ou toutes les lignes, en CSV ou en JSON, avec les mêmes filtres. Ce qu'une Spec a dépensé s'affiche aussi dans son panneau, face à sa propre limite. Pour tous les projets ensemble, choisissez **Statistiques de tous les projets** dans la barre de titre.

Avec des projets dans un profil dans le cloud, vous pouvez aussi voir [ce qu'ont dépensé tous vos ordinateurs](../cloud/2-several-computers.md#spending).

Un montant indisponible ne veut pas dire un appel gratuit. Le coût estimé (moteurs qui ne le communiquent pas) est signalé comme tel, et quand tous les moteurs sont sur un abonnement, le total est une estimation de ce que cela coûterait à l'usage, pas de l'argent facturé. Les abonnements des fournisseurs et les frais d'outils externes sont distincts des relevés de Specrails.

## Fixer des limites de dépense {#daily-budget}

Ouvrez les **Statistiques** d'un projet et allez à **Limites de dépense**. Fixez des limites **quotidiennes, hebdomadaires et mensuelles** pour ce projet, et pour toute l'app. Elles suivent votre heure locale. Laissez une case vide pour ne pas avoir de limite. C'est la plus basse des limites du projet et de l'app qui s'applique. **Paramètres ▸ Avancé** montre aussi la limite quotidienne de l'app.

Les limites comptent [séparément sur chaque ordinateur](../cloud/2-several-computers.md#spending), y compris pour un projet d'un profil dans le cloud.

Tant qu'une limite est atteinte :

- Les Specs construites seules attendent, et reprennent d'elles-mêmes quand la limite se réinitialise ou que vous la relevez.
- Lancer une Spec seule est refusé.
- La construction en direct continue : vous êtes là pour la suivre.

La liste **À traiter** signale la limite atteinte avec **Relever la limite**.

Chaque Spec a aussi sa propre limite de temps et de dépense, fixée au lancement. Voir [règles et limites](../building/2-rules-and-limits.md).

**Projection de fin de mois** et **Et si : chiffrer avec un autre modèle** sont des estimations. Sur un abonnement, le panneau montre des tours et les limites du forfait au lieu de dollars.

## Vérifier les limites de votre fournisseur

Les limites de votre fournisseur sont distinctes, et tout ce que vous utilisez avec ce compte y est décompté, même en dehors de Specrails. La barre d'état et **Paramètres ▸ Utilisation des abonnements** montrent chaque période d'utilisation et le moment où elle se réinitialise. Une Spec construite seule qui en atteint une se met en pause et reprend à la réinitialisation. Voir [fournisseurs d'IA](../integrations/1-ai-providers.md).
