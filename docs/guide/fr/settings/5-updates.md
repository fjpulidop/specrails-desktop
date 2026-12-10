# Garder Specrails à jour {#updates}

**Paramètres ▸ Mises à jour** maintient deux choses à jour : l'application Specrails Desktop et Specrails Core, le moteur intégré. Vous n'installez jamais Core séparément.

## Choisir un canal

**Dernière** (par défaut) reçoit chaque version dès sa sortie. **Stable** ne reçoit que les versions qui ont passé au moins une semaine sur Dernière avec une CI verte, puis ont été promues. Le canal s'applique à Desktop et à Core ; passer de Dernière à Stable ne vous fait jamais revenir en arrière : vous restez sur votre version jusqu'à ce que Stable la rattrape. Chaque mise à jour est signée et vérifiée avant son installation.

## Mettre l'application à jour

Desktop vérifie au lancement et toutes les quelques heures. Quand une mise à jour est prête, un bouton **Mise à jour** apparaît dans la barre d'état dès que l'application est restée inactive un moment, jamais par-dessus une fenêtre ouverte. Ouvrez-le pour télécharger, installer et redémarrer, ou ignorez cette version. **Rechercher des mises à jour** dans les Paramètres fait la même chose à la demande.

Si des missions ou des exécutions travaillent encore, la carte de mise à jour le dit et propose **Installer quand rien ne tourne** (elle attend et redémarre toute seule) ou **Redémarrer maintenant** (le travail interrompu vous est proposé de nouveau après le redémarrage).

## Mettre Specrails Core à jour

La carte **Specrails Core** montre la version installée et son origine. Core ne se met jamais à jour tout seul : choisissez **Rechercher des mises à jour**, puis **Mettre à jour**. La nouvelle version s'applique à tous vos projets sans redémarrer l'application ; les exécutions déjà lancées gardent la version de Core qui les a créées. Si une mise à jour a été interrompue, la carte propose **Terminer la mise à jour**.

## Reprendre là où vous vous étiez arrêté

Après un redémarrage pour une mise à jour, une fermeture normale pendant que du travail tournait ou un arrêt inattendu, le lancement suivant affiche **Reprendre là où vous vous étiez arrêté** : les missions qui étaient en plein tour et les exécutions qui étaient en pause, chacune avec une case à cocher. Rien ne reprend tout seul. **Pas maintenant** ferme la liste ; les exécutions en pause restent dans À traiter.
