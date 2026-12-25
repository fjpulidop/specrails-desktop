# Piloter Specrails depuis une autre IA {#mcp-server}

Le serveur MCP de Specrails permet à un assistant d'IA comme Claude Code ou Codex de travailler avec Specrails : lire vos projets, définir et construire des Specs, et suivre le travail. L'agent de vos missions utilise les mêmes outils.

## Connecter Claude Code ou Codex

Le MCP de Specrails est activé par défaut. Ouvrez **Paramètres ▸ MCP** et cliquez sur **Connecter** à côté de Claude Code ou de Codex, ou lancez une seule commande dans un terminal :

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails s'ajoute à la configuration propre du client, garde une sauvegarde du fichier, n'écrit aucun jeton d'accès et vérifie la connexion tout de suite. Le relancer est sans risque. Démarrez ensuite une nouvelle session Claude Code ou Codex. **Copier la commande** vous donne la commande du client lui-même si vous préférez la lancer vous-même. Pour les autres assistants, appuyez sur **Copier la configuration** sous **Configuration du client** ; elle ne contient aucun jeton.

`specrails-desktop mcp status` montre quels clients sont installés et connectés. Si quelque chose ne marche pas, lancez `specrails-desktop mcp doctor`. Il vérifie l'app, le fichier du jeton d'accès, le pont et le Node qui le fait tourner, l'entrée de chaque client et une vraie connexion, et donne la correction pour chaque problème. Il ne change rien. Après une mise à jour de Node, cliquez de nouveau sur **Connecter** si votre assistant ne trouve plus Specrails.

## Décider de ce qu'un assistant peut faire

**Paramètres ▸ MCP** place les assistants connectés sous quatre niveaux de permission. **Lecture** est toujours activé ; **Écriture**, **Lancer l'IA** (construire des Specs et tout autre travail qui coûte de l'argent) et **Destructif** sont activés par défaut, et vous pouvez désactiver n'importe lequel. Un appel qui demande un niveau désactivé est refusé avec un message qui le nomme. Ces niveaux décident aussi de ce que peut faire [Companion](4-mobile-companion.md).

**Demander avant de dépenser** (dans le même panneau) est le montant au-dessus duquel un assistant doit vous demander avant de lancer un travail payant ; les livraisons, les pull requests et les suppressions demandent toujours. Les assistants reçoivent un seul ensemble compact de 11 outils, avec des étapes suivantes suggérées et des réponses dans votre langue. Vos missions utilisent aussi cet ensemble.

Chaque décision vous arrive sous forme d'un court menu, l'option recommandée en premier. Avant toute action irréversible, ou tout travail payant au-dessus de votre limite, l'assistant montre un aperçu et demande ; votre oui ne vaut que pour cette action précise. Le serveur MCP vit dans l'app et n'écoute que sur votre machine, Specrails doit donc être ouvert ; fermer la fenêtre le laisse tourner dans la barre des menus sur un Mac, et dans la zone de notification sous Windows et Linux.

Avec un profil dans le cloud, un assistant peut aussi voir ce que font vos autres ordinateurs et leur demander du travail. Il lui faut votre oui à chaque fois pour laisser entrer un ordinateur, pour [demander quelque chose à un autre](../cloud/3-ask-another-computer.md), pour continuer ici ce qu'il construit, pour retirer un projet du cloud et pour supprimer un profil ou le compte. Un ordinateur n'accepte des demandes que si vous l'avez permis dans sa propre fenêtre.

## Utiliser vos propres serveurs MCP dans les missions

**Serveurs MCP externes**, également dans **Paramètres ▸ MCP**, met vos propres serveurs à disposition de l'agent dans vos missions. Cochez un fournisseur pour en activer un, ou utilisez **Ajouter personnalisé**. Les missions utilisent ces outils sans vous demander d'abord, n'ajoutez donc que des serveurs de confiance.

## Pour les agents uniquement : connecter votre client

Quand une personne demande à un agent de se connecter, lisez le [runbook dédié de connexion MCP](https://specrails.dev/for-agents/mcp.md). Il couvre la connexion en une commande, l'enregistrement manuel pour Claude Code et Codex, la vérification et le dépannage. La version web est en Markdown simple et ne demande pas de JavaScript.

Gardez Specrails ouvert. Aucun jeton n'a sa place dans la configuration du client. L'enregistrement seul ne prouve pas la connexion : terminez `initialize`, `tools/list` et un appel en lecture seule, comme `specrails_overview` avec `{"action":"app"}`.

### Travailler avec plusieurs dépôts

Un projet possède un seul ensemble de Specs. Une Spec peut nommer plusieurs dépôts, et le même chemin dans deux dépôts n'est pas le même fichier.

### Définir et construire une Spec

La conversation d'une mission définit un Intent ; avec votre oui, il devient une Spec. Un seul agent la construit ensuite, en direct dans cette conversation ou seul sur un rail avec ses règles, et la livraison passe par une vérification de chaque critère et une revue indépendante. Un assistant lit une Spec avec `specrails_specs` (`record`) et l'attend avec `specrails_wait` ; le oui, et toute modification de la Spec, restent votre affaire.

### Lire le résultat

Un appel qui revient ne prouve pas que l'action a réussi : lisez ses erreurs et ses identifiants. Ne devinez jamais un identifiant ou un chemin à partir d'une ancienne conversation.
