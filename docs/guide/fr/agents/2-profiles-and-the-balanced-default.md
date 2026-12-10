# Utiliser les profils

Un profil enregistre le modèle utilisé par chaque rôle d'agent : vous pouvez ainsi choisir un jeu de modèles par rail. Les profils sont facultatifs : sans profil, chaque rôle utilise son modèle habituel.

## Créer votre premier profil

Ouvrez la [page Agents](1-meet-the-agents.md) puis son onglet **Profils**. Tant qu'il n'y a pas de profil, choisissez l'une des options :

- **Migrer depuis les agents actuels** crée un profil nommé `default` avec les trois rôles et le modèle par défaut de votre fournisseur. Commencez par là.
- **Profil vierge** part de zéro.

Les profils fonctionnent avec Claude. Codex et les moteurs locaux ne les utilisent pas.

## L'utiliser sur un rail

Dès qu'un projet a un profil, un sélecteur de profil apparaît sur ses rails lorsqu'ils exécutent Implement avec Claude. Choisissez un profil, ou **Aucun profil** ; le rail s'en souvient.

Le choix est figé au lancement. Modifier ou supprimer un profil plus tard ne change pas une exécution déjà démarrée.

Si vous n'en choisissez aucun, Specrails utilise le profil nommé `default`, s'il existe.

## Les comparer

Lancez des specs similaires avec des profils différents, puis ouvrez l'onglet **Utilisation**. Il montre pour chaque profil ses jobs, le nombre de réussites, leur durée et les tokens consommés. Un modèle moins cher qui demande plus de relances ne fait peut-être pas économiser quoi que ce soit.

Ensuite : [choisir un modèle par rôle](3-customizing-models-per-agent.md).
