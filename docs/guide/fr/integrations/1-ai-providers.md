# Connecter un fournisseur d'IA {#ai-providers}

Specrails fonctionne avec l'IA que vous avez déjà : une CLI de code connectée sur votre ordinateur, comme Claude Code ou Codex, ou un modèle que vous faites tourner vous-même. Votre compte chez le fournisseur et sa facturation restent les vôtres.

## Connecter une CLI

1. Installez la CLI en suivant ses instructions officielles et connectez-vous avec le compte que vous voulez utiliser.
2. Ouvrez **Paramètres ▸ Fournisseurs d'IA**. Specrails trouve les CLI présentes sur cet ordinateur et indique si chacune est connectée.
3. Choisissez le fournisseur et le modèle dans une mission ou sur un rail.

Être connecté ne garantit pas qu'il reste du quota pour le prochain appel. Si un appel échoue à cause de la connexion ou d'une ancienne version, corrigez cela avant de relancer du travail.

## Voir ce qu'il reste de votre forfait

La barre d'état affiche un petit anneau par fournisseur, qui se remplit à mesure que vous utilisez votre abonnement. Cliquez dessus pour voir chaque fenêtre d'usage et le moment de sa réinitialisation. **Paramètres ▸ Utilisation des abonnements** montre la même chose plus en détail. Les chiffres incluent ce que vous utilisez en dehors de Specrails.

## Ajouter un moteur local

Un moteur local est n'importe quel serveur doté d'un endpoint compatible OpenAI, comme Ollama, llama.cpp, LM Studio ou vLLM.

1. Dans **Paramètres ▸ Fournisseurs d'IA**, choisissez **Afficher les connexions aux fournisseurs** puis **Ajouter un moteur local**.
2. Saisissez un identifiant et l'**URL de base de l'API**, par exemple `http://127.0.0.1:11434/v1`.
3. Si le serveur demande une clé, saisissez le **nom** de la variable d'environnement qui la contient. Specrails ne stocke jamais la clé.
4. Appuyez sur **Tester la connexion**. Elle liste les modèles que le serveur propose.
5. Choisissez un **Modèle par défaut** et enregistrez.

Le moteur est alors disponible dans les rails, Add Spec et les missions.

- **Fenêtre de contexte (tokens)** doit correspondre à la taille réelle de votre serveur. Les missions en demandent une grande : 64k tokens ou plus.
- **Boucle de l'agent** vaut **Compact** pour les petits modèles (moins de 30B environ) ou **Libre** pour les modèles puissants. **Recommandé pour les petits modèles** applique les options qui marchent le mieux avec des modèles de 7 à 14B.
- Le **Coût** reste inconnu tant que vous n'indiquez pas de tarifs ; il est alors signalé comme estimé.
- Les profils d'agents, les rôles personnalisés et les pièces jointes ne fonctionnent pas avec les moteurs locaux.

La qualité dépend du modèle. Essayez-le dans une session Explorer avant de lui confier toute une implémentation.

Si l'application dit que la variable n'est pas définie, c'est parce qu'une application ouverte depuis le Dock, le Finder ou le menu Démarrer ne voit pas les variables de votre shell. Définissez-la au niveau du système, ou lancez Specrails depuis un terminal qui l'a.

## Ce qui quitte votre ordinateur

Specrails garde ses enregistrements sur votre ordinateur. Le fournisseur que vous choisissez reçoit les messages, les fichiers et les références dont une requête a besoin. Un moteur local les reçoit sur votre propre serveur.

Les fournisseurs diffèrent par ce qu'ils prennent en charge, comme l'effort de raisonnement ou l'orientation d'une réponse en cours. Voir [choisir un moteur par rail](../pipeline/4-picking-an-engine-per-rail.md), ainsi que [connecteurs et sous-agents dans les missions](6-agent-chat.md).
