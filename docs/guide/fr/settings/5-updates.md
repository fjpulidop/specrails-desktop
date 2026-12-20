# Garder Specrails à jour {#updates}

**Paramètres ▸ Mises à jour** garde deux choses à jour : l'app Specrails Desktop et Specrails Core, le moteur intégré. Vous n'installez jamais Core séparément.

## Choisir un canal

**Dernière** (par défaut) reçoit chaque version dès sa sortie. **Stable** ne reçoit que les versions qui ont passé au moins une semaine sur Dernière avec une CI au vert, puis ont été promues. Le canal s'applique à Desktop et à Core ; passer de Dernière à Stable ne vous fait jamais revenir en arrière, vous restez sur votre version jusqu'à ce que Stable la rattrape. Chaque mise à jour est signée et vérifiée avant son installation.

## Mettre à jour l'app

Desktop vérifie au lancement et toutes les quelques heures. Quand une mise à jour est prête, un bouton **Mise à jour** apparaît dans la barre d'état une fois l'app inactive un moment, jamais par-dessus une fenêtre ouverte. Ouvrez-le pour télécharger, installer et redémarrer, ou ignorer cette version. **Rechercher des mises à jour** dans les Paramètres fait la même chose à la demande.

Si des agents travaillent encore, la carte de mise à jour le dit et propose **Installer quand rien ne tourne** (elle attend et redémarre d'elle-même) ou **Redémarrer maintenant**. Les Specs construites seules reprennent d'elles-mêmes après le redémarrage.

## Mettre à jour Specrails Core

La carte **Specrails Core** montre la version installée et sa provenance. Core ne se met jamais à jour tout seul : choisissez **Rechercher des mises à jour**, puis **Mettre à jour**. La nouvelle version s'applique à tous vos projets sans redémarrer l'app. Si une mise à jour a été interrompue, la carte propose **Terminer la mise à jour**.

## Reprendre là où vous vous étiez arrêté

Après un redémarrage pour une mise à jour, une fermeture normale alors que du travail tournait ou un arrêt inattendu, le lancement suivant affiche **Reprendre là où vous vous étiez arrêté** : les missions qui étaient en plein tour, chacune avec une case à cocher. Rien ne reprend tout seul, sauf les Specs construites seules. **Pas maintenant** ferme la liste.
