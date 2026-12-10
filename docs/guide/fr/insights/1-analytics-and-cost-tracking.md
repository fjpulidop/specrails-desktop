# Voir ce que vous dépensez

Analytics montre où va votre dépense d'IA et vous permet de la limiter.

## Lire la page Analytics

La page **Analytics** d'un projet compte chaque appel d'IA de ce projet : rails, loops et jobs, rédaction de specs, résumés de fichiers, analyse d'échecs, ainsi que les tours de mission et d'Intent rattachés au projet. Les missions sans projet rattaché ne sont comptées que dans la vue de tous les projets. Chaque appel appartient à l'une de cinq catégories qui disent pourquoi il a été dépensé : **Implémentation**, **Missions**, **Specs**, **Code** et **Support**.

De haut en bas, vous trouvez :

- **Dépenses** : le total de la période, comparé à la précédente.
- **Où est passé l'argent** et **Chronologie quotidienne**.
- **Par fournisseur** et **Modèles**.
- **Budget**.
- **Top specs** : les plus coûteuses.
- **Toutes les invocations** : chaque appel d'IA, une ligne chacun.
- **Plus de répartitions** : délai de décision, économie des loops et autres comparaisons.

Filtrez par période, catégorie et moteur en haut. Le menu d'export télécharge un résumé ou toutes les lignes, en CSV ou en JSON, avec les mêmes filtres. Le coût d'une spec apparaît sous son titre. Pour tous les projets ensemble, choisissez **Analytics de tous les projets** dans la barre de titre.

## Comparer ce qui est comparable

Examinez le fournisseur, le modèle, la durée, les tokens et le coût de l'exécution quand ils sont disponibles. Un montant indisponible ne signifie pas une exécution gratuite. Un coût estimé (moteurs qui ne le communiquent pas) est signalé comme tel, et quand tous les moteurs sont sous abonnement, le total est une estimation équivalente en API, pas de l'argent facturé. Les abonnements des fournisseurs, les limites de compte et les frais d'outils externes sont distincts de l'historique local de Specrails.

Comparez des exécutions de périmètre et de critères d'acceptation similaires. Incluez les relances et le travail de revue : une première tentative peu coûteuse peut donner un résultat final plus cher. Les exécutions échouées ou interrompues restent hors des moyennes de coût, mais comptent dans le total des exécutions et le taux d'échec.

## Fixer des limites de dépense {#daily-budget}

Ouvrez **Analytics** d'un projet et allez à **Budget**. Vous pouvez définir :

- **Des limites quotidiennes, hebdomadaires et mensuelles**, pour ce projet ou pour toute l'application. Elles suivent votre heure locale.
- **Une limite par exécution.** Une exécution se met en pause et vous demande quand son propre coût atteint le montant.

Laissez un champ vide pour ne pas fixer de limite. La plus basse entre la limite du projet et celle de l'application s'applique.

Quand une limite est atteinte, la file se met en pause, les rails ne se lancent pas et un loop en cours s'arrête entre deux étapes. Votre liste À traiter propose alors **Relever le plafond**. Un loop qui n'attend que la limite quotidienne reprend de lui-même le lendemain.

La limite par exécution est vérifiée avant chaque étape d'IA : une étape très coûteuse peut donc encore la dépasser. **Projection de fin de mois** et **Et si : chiffrer avec un autre modèle** sont des estimations. Avec un abonnement, le panneau affiche les tours et les limites du forfait au lieu de dollars.

## Vérifier les limites de votre fournisseur

Les limites de votre fournisseur sont distinctes, et tout ce que vous utilisez sur ce compte compte, y compris en dehors de Specrails. La barre d'état et **Paramètres ▸ Utilisation des abonnements** montrent chaque fenêtre d'usage et le moment de sa réinitialisation. Voir [fournisseurs d'IA](../integrations/1-ai-providers.md).
