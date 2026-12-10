# Piloter Specrails depuis une autre IA {#mcp-server}

Le serveur MCP de Specrails permet à un assistant d'IA comme Claude Code ou Codex de travailler avec Specrails : lire vos projets, écrire des specs, lancer des rails et suivre le travail. L'agent de vos missions utilise les mêmes outils.

## Connecter Claude Code ou Codex

Specrails MCP est activé par défaut. Ouvrez **Paramètres ▸ MCP** et cliquez sur **Connecter** à côté de Claude Code ou de Codex, ou lancez une commande dans un terminal :

```bash
specrails-desktop mcp connect --client claude   # ou codex
```

Specrails s'ajoute à la configuration propre du client, garde une sauvegarde du fichier, n'écrit aucun jeton d'accès et vérifie aussitôt la connexion. Le relancer est sans risque. Ouvrez ensuite une nouvelle session Claude Code ou Codex. **Copier la commande** vous donne la commande du client si vous préférez la lancer vous-même. Pour les autres assistants, appuyez sur **Copier la configuration** sous **Configuration du client** ; elle ne contient aucun jeton.

`specrails-desktop mcp status` indique quels clients sont installés et connectés. Si quelque chose ne marche pas, lancez `specrails-desktop mcp doctor`. Il vérifie l'app, le fichier du jeton d'accès, le pont et le Node qui l'exécute, l'entrée de chaque client et une vraie connexion, puis donne la solution à chaque problème. Il ne change rien. Après une mise à jour de Node, cliquez de nouveau sur **Connecter** si votre assistant ne trouve plus Specrails.

## Décider de ce qu'un assistant peut faire

**Paramètres ▸ MCP** encadre les assistants connectés avec quatre niveaux de permission. **Lecture** est toujours activé ; **Écriture**, **Lancer l'IA** (lancer des rails et des exécutions qui coûtent de l'argent) et **Destructif** sont activés par défaut, et vous pouvez désactiver n'importe lequel. Un appel qui exige un niveau désactivé est refusé avec un message qui le nomme. Ces niveaux décident aussi de ce que [Companion](4-mobile-companion.md) peut faire. L'agent de vos missions suit son propre [niveau de permission](6-agent-chat.md).

**Demander avant de dépenser** (dans le même panneau) est le montant au-delà duquel un assistant doit vous demander avant de démarrer un travail payant ; les fusions, les pull requests et les suppressions demandent toujours. Avec **Outils MCP simplifiés** activé (par défaut), les assistants reçoivent un ensemble compact de 15 outils, avec des étapes suivantes suggérées et des réponses dans votre langue. Vos missions utilisent aussi cet ensemble.

Chaque décision vous parvient sous forme de court menu, l'option recommandée en premier. Avant toute action irréversible, ou tout travail payant au-delà de votre limite, l'assistant affiche un aperçu et vous demande ; votre accord ne vaut que pour cette action précise. Le serveur MCP vit dans l'application et n'écoute que sur votre machine : Specrails doit donc être en marche ; fermer la fenêtre le laisse tourner dans la zone de notification.

## Utiliser vos propres serveurs MCP dans les missions

**Serveurs MCP externes**, aussi dans **Paramètres ▸ MCP**, met vos propres serveurs à la disposition de l'agent dans vos missions. Cochez un fournisseur pour en activer un, ou utilisez **Ajouter personnalisé**. Les missions utilisent ces outils sans vous demander d'abord : n'ajoutez que des serveurs de confiance.

## Réservé aux agents : connecter votre client

Quand une personne demande à un agent de se connecter, lisez le [guide de connexion MCP dédié](https://specrails.dev/for-agents/mcp.md). Il couvre la connexion en une commande, l'enregistrement manuel pour Claude Code et Codex, la vérification et le dépannage. La version web est du Markdown simple et ne nécessite pas JavaScript.

Gardez Specrails en marche. Aucun jeton n'a sa place dans la configuration du client. L'enregistrement seul ne prouve pas la connexion : terminez `initialize`, `tools/list` et un appel en lecture seule, par exemple `specrails_overview` avec `{"action":"app"}`.

### Travailler avec plusieurs dépôts

Un projet possède un backlog. Une spec peut nommer plusieurs dépôts, et le même chemin dans deux dépôts n'est pas le même fichier. Utilisez les rails et les loops pour modifier plusieurs dépôts.

### Piloter un Intent

Un agent peut mener tout un Intent. `intent_start` envoie son message comme premier tour. `intent_add_repository` ajoute un dépôt à l'Intent et `intent_launch_order` enregistre l'ordre entre les pull requests des dépôts. `intent_hand_off` et `intent_relaunch` acceptent `options.verifyInCi` pour laisser la vérification à la CI quand une vérification ne peut pas tourner ici. L'aperçu de la remise nomme les dépôts qui n'ont aucune vérification.

### Lire le résultat

Un appel qui revient ne prouve pas que l'action a réussi : lisez ses erreurs et ses identifiants. Ne devinez jamais un identifiant ou un chemin à partir d'une ancienne conversation.
