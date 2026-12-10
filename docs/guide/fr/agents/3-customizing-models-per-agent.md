# Choisir un modèle par rôle

Planifier un changement est plus difficile que faire une simple modification. Un profil vous permet de donner à chaque rôle d'agent le modèle qu'il mérite.

## Changer un modèle

1. Ouvrez la [page Agents](1-meet-the-agents.md), puis **Profils**.
2. Sélectionnez un profil.
3. Choisissez un modèle pour chaque agent.
4. Choisissez **Enregistrer**.

La prochaine exécution avec ce profil utilise les nouveaux modèles. Les exécutions déjà lancées gardent les leurs.

## Garder deux profils

Une façon simple de travailler : **Dupliquer** `default` deux fois et ne changer que les modèles :

- `fast` : des modèles moins chers, pour les changements petits et sans risque.
- `max` : vos modèles les plus puissants, pour du code peu familier ou de gros changements.

Les noms s'écrivent avec des lettres minuscules, des chiffres et des tirets. Un profil doit conserver les trois rôles ; en cas de problème, **Enregistrer** reste désactivé et indique combien de points corriger.

Gardez un modèle puissant pour le relecteur, même dans `fast` : c'est la dernière vérification avant que le résultat ne vous parvienne.

## Sans profils

Vous pouvez aussi choisir l'[IA et le modèle d'un rail](../pipeline/4-picking-an-engine-per-rail.md). Pour vos propres loops, définissez les agents et leurs modèles dans le [Loop Builder](../pipeline/5-the-loop-builder.md).
