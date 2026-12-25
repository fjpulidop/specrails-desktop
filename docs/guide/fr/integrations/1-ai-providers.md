# Connecter un fournisseur d'IA {#ai-providers}

Specrails fonctionne avec l'IA que vous avez déjà : une CLI de code connectée sur votre ordinateur (Claude Code, Codex, Gemini ou Kimi), ou un modèle que vous faites tourner vous-même. Votre compte chez le fournisseur et sa facturation restent les vôtres.

## Connecter une CLI

1. Installez la CLI en suivant ses instructions officielles et connectez-vous avec le compte que vous voulez utiliser.
2. Ouvrez **Paramètres ▸ Fournisseurs d'IA**. Specrails trouve les CLI présentes sur cet ordinateur et indique si chacune est connectée.
3. Choisissez le fournisseur, le modèle et l'effort dans chaque mission. La Spec qu'elle définit est construite avec les mêmes.

Être connecté ne garantit pas de quota pour l'appel suivant. Si un appel échoue à cause de la connexion ou d'une ancienne version, corrigez-le avant de construire quoi que ce soit.

## Voir ce qu'il reste de votre forfait

La barre d'état affiche un petit anneau par fournisseur, qui se remplit à mesure que vous utilisez votre abonnement. Cliquez dessus pour voir chaque fenêtre d'utilisation et le moment où elle se réinitialise. **Paramètres ▸ Utilisation des abonnements** montre la même chose plus en détail. Les chiffres incluent ce que vous utilisez en dehors de Specrails.

## Ajouter un moteur local

Un moteur local est n'importe quel serveur avec un endpoint compatible OpenAI.

1. Dans **Paramètres ▸ Fournisseurs d'IA**, choisissez **Afficher les connexions des fournisseurs**, puis **Ajouter un moteur local**.
2. Saisissez un identifiant et l'**URL de base de l'API**, par exemple `http://127.0.0.1:11434/v1`.
3. Si le serveur a besoin d'une clé, saisissez le **nom** de la variable d'environnement qui la contient. Specrails ne stocke jamais la clé.
4. Appuyez sur **Tester la connexion**. La liste des modèles proposés par le serveur s'affiche.
5. Choisissez un **Modèle par défaut** et enregistrez.

Le moteur est alors disponible dans les missions.

- **Fenêtre de contexte (tokens)** doit correspondre à la taille réelle de votre serveur. Les missions en demandent une grande : 64k tokens ou plus.
- **Boucle de l'agent** vaut **Compacte** pour les petits modèles (moins d'environ 30B) ou **Libre** pour les modèles puissants. **Recommandé pour les petits modèles** règle les options qui marchent le mieux avec des modèles de 7 à 14B.
- **Coût** reste inconnu sauf si vous saisissez des tarifs ; il est alors signalé comme estimé.
- Les pièces jointes ne fonctionnent pas avec les moteurs locaux.

La qualité dépend du modèle. Essayez-le sur une petite Spec, en direct, avant de lui confier seul tout un changement.

Si l'app indique que la variable n'est pas définie, c'est qu'une app ouverte depuis le Dock, le Finder ou le menu Démarrer ne voit pas les variables de votre shell. Définissez-la pour tout le système, ou lancez Specrails depuis un terminal qui la connaît.

## Ce qui quitte votre ordinateur

Specrails garde ses relevés sur votre ordinateur. Le fournisseur que vous choisissez reçoit les messages, les fichiers et les références dont une requête a besoin. Un moteur local les reçoit sur votre propre serveur.

Les projets que vous mettez dans un profil dans le cloud vont aussi vers Specrails Cloud, chiffrés. Voir [ce qui y va et ce qui n'y va pas](../cloud/1-profiles.md#what-travels).

Les fournisseurs diffèrent dans ce qu'ils prennent en charge, comme l'effort de raisonnement ou l'orientation d'une réponse en cours. Voir [connecteurs et sous-agents dans les missions](../missions/6-organize-missions.md).
