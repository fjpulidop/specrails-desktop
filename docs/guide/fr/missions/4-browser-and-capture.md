# Naviguer, capturer et annoter

Utilisez le navigateur de la mission pour examiner l’application que vous construisez et donner à l’agent un contexte visuel concret.

## Choisir la bonne surface

L’application native utilise WebKit sur macOS et WebView2 sur Windows pour la navigation dans les missions. Les workflows de développement et de capture dans le navigateur utilisent une surface reposant sur Playwright. Le rendu, l’authentification et les capacités de capture diffèrent entre elles ; une vue de navigateur n’est pas automatiquement un enregistrement de tout votre bureau.

Ouvrez la page concernée, choisissez la taille d’affichage et attendez qu’elle se charge. Les fenêtres de connexion appartiennent à cette session de navigation ; terminez l’authentification dans la fenêtre visible, puis revenez à l’application. Ne collez pas de mots de passe ni de jetons de session dans la mission.

## Rendre le retour précis

Sélectionnez la zone ou l’élément concerné, puis annotez la capture dans l’éditeur avant de la joindre à la mission. Les sélections terminées, y compris les captures en taille complète, passent par cette étape de revue. Annulez pour abandonner la capture ; si l’ajout échoue, gardez l’éditeur ouvert et réessayez sans perdre les annotations. Expliquez ce qui ne va pas, ce qui devrait se passer à la place et comment le vérifier. Par exemple : « À cette largeur, garder l’action principale visible sans défilement horizontal. »

Avant de déplacer une mission vers une autre fenêtre, terminez ou annulez une capture en cours. Le transfert natif peut conserver sa session de navigation ; le mode de repli dans le navigateur peut exiger de fermer d’abord sa surface de capture. Une capture d’écran prouve ce qui était visible, pas que le comportement de la page est correct.
