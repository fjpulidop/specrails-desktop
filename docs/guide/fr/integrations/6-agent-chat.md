# Pilotez Specrails en discutant (Agent Chat)

L'**Agent Chat** est un copilote qui vit *à l'intérieur* de Specrails et peut piloter toute l'application à votre place. Au lieu de cliquer à travers projets, specs, rails et analyses, il vous suffit de demander : *« combien de jobs ont réussi cette semaine ? »*, *« crée une spec pour la connexion sociale dans le projet API »*, *« lance les trois specs les plus prioritaires et préviens-moi quand ils sont finis »*. Il exécute le travail en appelant les propres outils de Specrails — les mêmes que ceux exposés par le [serveur MCP](mcp-server) — pendant que vous voyez le tableau de bord se mettre à jour en direct derrière lui.

> **À ne pas confondre avec les agents du pipeline.** La section *Agents* (Architect → Developer → Reviewer) concerne *la manière dont un rail implémente une spec*. L'**Agent Chat** est un unique assistant qui *pilote l'application elle-même*. Deux choses différentes, un même mot.

## Comment l'ouvrir

Une **bulle** flottante se trouve en bas de la fenêtre : cliquez dessus pour ouvrir le panneau, ou appuyez sur **⌘⇧A** (**Ctrl+Shift+A** sous Windows/Linux) depuis n'importe où. Le panneau est une vraie fenêtre que vous pouvez déplacer, redimensionner, agrandir et renvoyer dans la bulle ; il se souvient de l'endroit où vous l'avez laissé.

Il est **non modal, volontairement** : le tableau de bord derrière lui reste vivant, donc quand l'agent lance un rail ou crée une spec vous le voyez apparaître en temps réel — vous ne regardez pas un écran figé.

## Réutiliser le texte sélectionné

Sélectionnez du texte dans une conversation de mission pour ouvrir son menu contextuel.

**Poser une question** ouvre une conversation à part sur la sélection, comme une petite question en passant. Tapez une question, ou appuyez sur Entrée dans une zone vide pour faire expliquer le texte dans le contexte de cette mission. La réponse s'appuie sur la conversation précédente de la mission, et vous pouvez poser d'autres questions. Rien n'est enregistré : la mission, sa zone de saisie et sa session d'agent ne sont pas touchées, et fermer la fenêtre efface la conversation à part. Le pied de page indique le modèle qui a répondu.

**Ajouter à la mission**
l'envoie à cette même mission, via sa file normale si elle est occupée, et conserve
le brouillon inachevé de votre zone de saisie.

**Démarrer une autre mission** propose **À partir de zéro** (seulement la sélection) et
**Avec le contexte · Fork** (l'historique et ses pièces jointes jusqu'au dernier message
couvert par la sélection, inclus). Les deux ajoutent un volet divisé, conservent les volets
existants et placent le texte sélectionné dans la nouvelle zone de saisie pour que vous le modifiiez. Appuyez sur Entrée
quand vous êtes prêt ; ouvrir la mission n'envoie rien. Le fork utilise sa propre
session d'agent et des copies des fichiers, et affiche le titre de la mission d'origine.
Les cartes héritées sont des enregistrements en lecture seule ; leurs actions ne sont pas répétées.

Vous pouvez aussi faire un clic droit sur la sélection ou appuyer sur **Shift+F10**. Utilisez les flèches pour
parcourir le menu et **Échap** pour le fermer. Sélectionnez des messages terminés ;
le texte encore en cours de diffusion ou en attente dans la file n'est pas encore disponible.

## Plusieurs missions côte à côte {#split-view}

Faites un clic droit sur une mission dans la barre latérale (ou appuyez sur **Shift+F10**) et choisissez **Vue partagée**, **Ouvrir à droite** ou **Ouvrir en dessous**. La vue partagée la place à côté de la mission en cours s'il y a de la place pour les deux, sinon en dessous. Pour ouvrir une **nouvelle** mission à côté de celle en cours, utilisez la flèche de **New mission** (ou un clic droit, ou un appui long) : **Ouvrir à droite**, **Ouvrir en dessous** ou, dans l'app de bureau, **Ouvrir dans une nouvelle fenêtre**. Vous pouvez aussi glisser le bouton **New mission** sur une mission : la moitié où elle s'ouvrira s'éclaire, et elle s'ouvre là quand vous relâchez (Échap annule). Les missions de la barre latérale se glissent de la même façon : déposez-en une à côté d'une mission pour l'y ouvrir, ou sur un autre panneau pour l'y déplacer (la mission du panneau principal reste en place). Pour renommer une mission, choisissez **Renommer** dans ce même menu ou double-cliquez sur son nom dans la barre latérale : le nom devient un champ entièrement sélectionné ; **Entrée** enregistre, **Échap** garde l'ancien nom et un nom vide rétablit le titre automatique.

- **Redimensionner :** faites glisser la ligne entre deux missions. Elle s'aimante au milieu ; un double-clic partage l'espace équitablement. Ligne sélectionnée, les flèches la déplacent (Shift pour de plus grands pas) et Début la recentre.
- **Menu de disposition** (le bouton colonnes dans l'en-tête de chaque mission) : ouvrir une autre mission à droite ou en dessous, déplacer la mission à gauche, à droite, en haut ou en bas, l'échanger avec une autre, l'agrandir, égaliser toutes les missions ou la fermer. Les options qui rendraient une mission trop petite (moins d'environ 360 × 240 px) sont désactivées.
- **Raccourcis :** **⌥⌘]** / **⌥⌘[** mission suivante ou précédente, **⌘⇧↵** agrandir ou restaurer, **⌥⌘=** égaliser, **⌥⌘W** fermer la mission en cours (sous Windows/Linux, Ctrl+Alt au lieu de ⌥⌘ et Ctrl+Shift+Entrée).
- **Petites fenêtres :** quand les missions ne tiennent plus, elles s'empilent : une rangée d'onglets en haut choisit celle affichée, les autres continuent de tourner. L'onglet ouvert porte les commandes de la mission (partage, fermeture et menu ⋮) à côté de son nom, et un double-clic sur un onglet renomme la mission ; quand la fenêtre s'élargit, elles retournent dans l'en-tête de chaque mission.

La disposition et ses tailles sont conservées dans cette fenêtre d'un redémarrage à l'autre ; les missions archivées ou supprimées sont écartées. Fermer le panneau d'une mission ne l'arrête ni ne la supprime jamais.

Quand l'agent écrit pendant votre absence (app en arrière-plan ou autre mission ouverte), une ligne **Nouveau** marque où il a commencé ; elle reste pendant la lecture et disparaît dès que vous écrivez dans cette mission.

## Le remplissage du contexte {#context-ring}

Un petit anneau à côté de la zone de message indique quelle part de la fenêtre de contexte de la mission la session du fournisseur a utilisée, telle que le fournisseur la signale. Cliquez dessus pour voir les tokens utilisés, la taille de la fenêtre et le modèle. Quand le fournisseur ne signale pas la fenêtre, ou vient de compacter le contexte, l'anneau reste vide et indique ce qui est inconnu. Les fournisseurs compactent le contexte d'eux-mêmes quand il se remplit.

**Repartir de zéro avec un résumé.** Depuis la fenêtre contextuelle de l'anneau (le bouton principal une fois le contexte rempli à 75 %), Specrails rédige un résumé de la mission : objectif, décisions, état actuel et prochaines étapes. Votre prochain message démarre alors une nouvelle session du fournisseur qui ne connaît que ce résumé. La conversation reste dans l'historique, et une ligne repliée **Session renouvelée · résumé** montre ce que sait la nouvelle session. Specrails vous demande d'abord de confirmer, et ce n'est pas disponible pendant qu'un tour est en cours ni quand la mission est en Intent, qui tourne dans sa propre session.

## Prérequis : le serveur MCP

L'Agent Chat pilote l'application via le **serveur MCP Specrails** intégré, il faut donc que celui-ci soit actif. S'il ne l'est pas, le panneau s'ouvre avec une bannière **Activer Specrails MCP** en un clic : appuyez dessus et c'est prêt (sans redémarrage). Voir [Contrôlez Specrails depuis n'importe quelle IA](mcp-server) pour les détails ; rien n'est installé, tout est local sur votre machine.

## Choisir ce sur quoi il travaille

L'en-tête comporte un **sélecteur de projet**. Choisissez un projet et tout ce que vous demandez s'y rapporte : *« lance ceux qui sont hautement prioritaires »* se résout pour ce projet. Laissez-le sur **Accueil** et l'agent travaille sur l'ensemble de votre configuration : il peut lister ou créer des projets et répondre à des questions qui embrassent tout. Si vous demandez quelque chose de spécifique à un projet en étant sur Accueil, il vous demandera lequel (ou proposera d'en créer un) plutôt que de deviner.

Choisir un projet ici **ne déplace pas** votre tableau de bord : la cible de l'agent et ce que vous regardez sont indépendants.

## Niveaux d'autorisation — c'est vous qui tenez la laisse

L'agent peut toucher à toute l'application, c'est donc à vous de décider quelle liberté vous lui accordez, via un **niveau** que vous changez en direct en appuyant sur **Shift+Tab** (le même cycle que celui de Claude Code). Chaque niveau inclut tout ce qui se trouve en dessous :

| Niveau | Ce qu'il peut faire |
|---|---|
| 👀 **Observer** | Lecture seule — lister et inspecter projets, specs, jobs, analyses. Rien ne change. |
| ✍️ **Modifier** | Ce qui précède **+** créer et modifier (specs, réglages, configuration de rails) — changements réversibles. |
| ⚡ **Opérer** | Ce qui précède **+** lancer du travail d'IA qui **coûte de l'argent** (rails, génération de specs). |
| 🔥 **Autonome** | Ce qui précède **+** supprimer et arrêter des choses — actions irréversibles. |

Commencez sur **Observer** et n'élevez le niveau que lorsque vous voulez que l'agent agisse. S'il tente quelque chose au-dessus du niveau actuel, il s'arrête et vous indique exactement quel niveau activer — il ne contourne jamais la limite. C'est distinct des niveaux de Réglages ▸ MCP, qui régissent les assistants *externes* ; le niveau ici ne concerne que cet agent intégré à l'application.

Passer **en Autonome** ne se fait jamais sur une simple touche : Shift+Tab depuis Opérer affiche un avis avec **Passer en Autonome**, et un nouveau Shift+Tab revient plutôt à Observer. Baisser le niveau est toujours immédiat.

## Quelques exemples de demandes

Une fois sur **Opérer**, essayez :

> *« Liste toutes les specs à faire du projet API, puis lance les trois plus prioritaires sur des rails séparés et surveille-les. »*
>
> *« Combien ai-je dépensé cette semaine, ventilé par projet ? »*
>
> *« Crée une spec pour un bouton de bascule mode sombre dans le projet web, avec une Contract Layer. »*
>
> *« Quelque chose a échoué dans le dernier lot — trouve les jobs en échec et résume pourquoi. »*

Les réponses arrivent en flux fluide et s'affichent déjà mises en forme (titres, tableaux, listes), chacune avec un petit bouton **copier**. Une étiquette d'état en bas montre ce que fait l'agent en ce moment — *Réflexion…*, *MCP · jobs*, *Terminal* — pour que vous connaissiez toujours son état.

Les blocs de code affichent leur langage et ont leur propre bouton **copier**. Si vous remontez pendant que l'agent écrit encore, une pastille **Nouveaux messages** apparaît au-dessus de la zone : cliquez-la pour revenir à la dernière réponse.

## Petits plus pratiques

- **Cliquez sur ce qu'il mentionne.** Dans une mission épinglée à un projet, les numéros de spec (`#12`) et les ids de job/run dans les réponses de l'agent sont des puces cliquables : une spec ouvre la fenêtre de détail du tableau, un id de job ouvre la vue du job en direct. Si la référence n'existe plus, une discrète note « introuvable » s'affiche.
- **Un bandeau pour vos exécutions.** Quand l'agent lance du travail, un seul bandeau juste au-dessus de la zone de message le suit : ce que fait l'exécution, en mots simples (« Rédaction de la spec à partir de vos modifications »), combien d'exécutions sont terminées, le temps et le coût réel jusqu'ici (`—` tant que le fournisseur n'a rien facturé). Quand une exécution a besoin de vous (créer la PR, réessayer, revenir dans Intent), le bandeau le dit avec une icône et des mots et propose cette seule action ; cliquez sur le bandeau pour ouvrir la carte complète de l'exécution juste au-dessus (Échap la ferme). Avec plusieurs exécutions, le bandeau montre d'abord celle qui a besoin de vous et un petit sélecteur (« Rail 1 · Rail 2 · +1 »). La conversation ne garde que ce qui s'est passé (« Lancé sur Rail 1 », « Rail 1 a échoué : … », « Livré : PR #812 ») et chaque ligne ouvre son exécution. Les missions qui attendent votre décision affichent un point dans la liste des missions. Les actions qui lancent une nouvelle exécution payante (**Relancer**, **Récupérer et réessayer**) ou que d'autres voient (Créer la PR, Publier) ne partent jamais du bandeau : il ouvre la carte avec le focus sur ce bouton, pour que vous confirmiez depuis la carte.
- **Le bandeau au clavier.** **⌥R** (**Alt+R** sous Windows/Linux) passe de la zone de message au bandeau de la mission où vous êtes ; appuyez à nouveau pour afficher ou masquer les détails de l’exécution, et **Échap** vous ramène où vous étiez. Hors d’un champ de texte, **⌥[** et **⌥]** passent d’une exécution à l’autre. Quand le bandeau a le focus, **P** suspend ou reprend un Intent et **H** le remet ; ces lettres n’agissent nulle part ailleurs. Appuyez sur **?** pour la liste complète.
- **Suivre le plan de travail.** Pendant que l’agent travaille, le bouton **Plan** ouvre son **Plan de travail** : ce qu’il s’est fixé et où il en est. Il suit en direct la propre liste de tâches de l’agent, étape par étape (la liste de tâches de Claude, le plan de Codex).
- **Historique des prompts.** Avec la zone vide, appuyez sur **↑**/**↓** pour parcourir ce que vous avez demandé auparavant (affiché en grisé pendant que vous défilez) ; commencez à taper pour le modifier, ou appuyez sur Entrée pour l'envoyer.
- **Modifiez la file.** Vous en avez envoyé d'autres pendant que l'agent travaillait ? Tant que des messages sont en file, **↑**/**↓** parcourt *ceux-ci* : la zone affiche le message sélectionné, vous le modifiez sur place, et **Entrée l'enregistre dans la file** (Échap annule ; votre brouillon non envoyé revient tel quel).
- **Répondez au clavier.** Quand l'agent propose des choix, chaque puce porte un numéro : appuyez sur **⌥1**…**⌥9** (**Alt+1**…**Alt+9** sous Windows/Linux), zone vide, pour en choisir un.
- **Annulez la suppression d'un message en file.** Supprimer un message en file affiche **Annuler** quelques secondes ; il revient dans la file.
- **Réduire sans rien perdre.** Cliquez sur la ✕ pour renvoyer le panneau dans la bulle — la conversation continue de tourner. Rouvrez-le et vous atterrissez sur le dernier message ; rien n'est à retaper.
- **Nouvelle conversation.** Le bouton **+** démarre un fil vierge ; l'historique vit au niveau de l'application, au-dessus de tout projet individuel.
- **Changer de mission et archiver.** Le sélecteur à côté du projet classe les conversations de la plus récente à la plus ancienne, indique les agents au travail et les messages en file, et propose une recherche au-delà de huit missions. **Archiver** conserve une mission et son historique sans expiration ; le travail en cours doit finir avant. Les missions archivées sont en lecture seule. **Restaurer** permet d’envoyer à nouveau. Seules les missions archivées proposent **Supprimer**, avec confirmation, vers **Supprimés récemment** pour 30 jours. **Annuler** (ou **⌘Z**) les remet dans les archives.

Dans la barre latérale Mission déployée, l'icône de filtre près de **Projets** ouvre trois choix : **Toutes** (toutes les missions non archivées, par défaut), **Actives** (seulement celles qui travaillent en ce moment) et **Archivées**. Le choix s'applique aux favoris, aux missions non assignées et à tous les projets à la fois, et il est conservé après rechargement. Tant que **Actives** ou **Archivées** est choisi, l'icône reste allumée avec un point, pour que vous sachiez toujours que la liste est filtrée.

Les missions favorites appartiennent à la mission, pas à une fenêtre : toutes les fenêtres de Specrails, l'app Companion et le MCP voient et modifient les mêmes favorites.

- **Retrouvez une mission de n'importe où.** Appuyez sur **⌘K** (ou le bouton **Rechercher** de la barre latérale en mode Agent) et tapez n'importe quel fragment dont vous vous souvenez — un mot du titre *ou* de ce qui a été dit dedans. Les missions correspondent instantanément par titre depuis la mémoire, puis un instant plus tard arrivent les correspondances par contenu avec le passage surligné, le projet épinglé et la date de dernière activité. En mode Agent, les missions forment le premier groupe ; sur le tableau, elles suivent les Projets. Entrée ouvre la mission.

## Cartes de lancement et cartes d'exécution

- **L'agent propose, vous appuyez sur Play.** Demandez-lui de placer des specs sur un rail (« prépare #12 et #14 sur un rail ») et, au lieu de le décrire, il vous remet une **carte de lancement** : le rail (ou un nouveau), les specs, moteur, modèle, effort, profil, loop, PR cible et branche de base optionnelles — tout prérempli avec sa recommandation et tout modifiable. Changez ce que vous voulez et appuyez sur **Play**. Dites « lance-le maintenant » et il lance directement.
- **Une seule carte suit l'exécution.** Après Play, la proposition se fige en « Lancé → Rail N » et une **carte d'exécution** prend le relais : état, temps écoulé, ce que fait le pipeline, bouton de log et Arrêter. Quand le travail est prêt à relire, la même carte devient la carte PR habituelle (créer la PR, intégrer en local, abandonner).
- **Les échecs parlent.** Si une exécution échoue ou se bloque, la carte affiche la raison en clair et propose les vraies options — Reprendre, Récupérer, Approuver, Relancer, Abandonner — et l'agent publie un court compte rendu expliquant ce qui s'est passé et ce qu'il recommande. Il ne reprend ni ne relance jamais seul ; vous décidez depuis la carte.
- **Sans git, pas de phase PR.** Un projet sans dépôt git (ou sans commits) a quand même une carte d'exécution — progression, log, échec et récupération — mais il n'y a ni branche ni étape PR ; la carte le dit.
- **`@rail-N`.** Tapez `@` et choisissez un rail pour le référencer dans votre message, avec ses specs et son état : libre, occupé ou en attente de décision.

## Sous-agents

Certains fournisseurs peuvent confier des parties d'une tâche à des **sous-agents** : des assistants qui travaillent en parallèle et continuent après la réponse de l'agent. Les sous-agents sont **activés par défaut** ; désactivez-les par projet pour contenir les coûts, car ils multiplient le coût d'une demande.

- **Désactivez-les par projet.** Ouvrez **Réglages → Sous-agents** du projet et désactivez **Autoriser les sous-agents dans ce projet**. Cela couvre les missions, l'exploration et les affinages du projet ; les pipelines Implement ne sont jamais concernés. Les missions sans projet suivent **Paramètres → Fournisseurs d'IA → Autoriser les sous-agents dans les missions sans projet**.
- **Choisissez qui les exécute.** Sous **Exécuter les sous-agents avec**, l'option par défaut **Comme l'agent de la mission** laisse le CLI de la mission les lancer nativement : c'est le plus rapide, et ils partagent son cache de prompt. Choisissez plutôt un fournisseur, un modèle et un effort pour mélanger les fournisseurs — par exemple une mission Codex avec des sous-agents Claude. Les missions déjà sur ce fournisseur restent natives avec ce modèle ; sur un autre fournisseur, Specrails lance lui-même chaque sous-agent, qui démarre à froid et peut coûter plus, mais vous donne plus de contrôle et affiche le coût réel de chacun. Specrails demande une confirmation avant le changement, et ces sous-agents portent un badge de fournisseur dans la mission.
- **Suivez leur travail.** Les agents lancés par une réponse apparaissent sur une ligne compacte sous cette réponse. Elle reste ouverte pendant qu'ils travaillent et se replie en un résumé avec la durée et les jetons totaux une fois qu'ils ont tous fini. Dépliez une ligne pour lire son résultat et son coût, ou suivre son activité en direct. Chaque lancement reste à sa place dans la conversation : les suivants ne se mélangent jamais aux précédents. Arrêtez un agent en cours depuis sa ligne, ou tous depuis la ligne de résumé.
- **L'agent reprend tout seul.** Quand les agents en arrière-plan ont fini, l'agent continue et publie ce qu'ils ont trouvé, marqué *Suite après les agents en arrière-plan*.
- **Changer le réglage est sans risque.** Une mission dont des agents tournent applique le changement quand ils ont fini ; elle vous l'indique et propose **Arrêter les agents et appliquer**.
- **Rien ne redémarre dans votre dos.** Les agents interrompus par un redémarrage restent marqués interrompus ; **Relancer** rédige seulement un message demandant à l'agent de refaire ce travail.

## Connecteurs dans les missions {#connectors}

Les missions peuvent utiliser les connecteurs et serveurs MCP déjà configurés dans chaque fournisseur : vos **connecteurs de compte claude.ai** (Google Drive, Gmail…) et les serveurs de `~/.claude.json` quand la mission tourne sur Claude, les serveurs de `~/.codex/config.toml` sur Codex, et ceux de Gemini sur Gemini. Ouvrez **Paramètres → Fournisseurs d'IA → Connecteurs dans les missions** pour les voir, groupés par fournisseur.

- **Tout est activé au départ.** Un connecteur ajouté plus tard l'est aussi. Désactivez ceux dont vos missions n'ont pas besoin : chacun peut ajouter des milliers de tokens à chaque requête.
- **Tailles.** **Mesurer les tailles** démarre une fois chaque serveur MCP local et indique combien d'outils il propose et combien de tokens environ prennent leurs définitions. Claude envoie ces définitions en entier à chaque requête ; Codex ne les charge que lorsque l'agent recherche un outil, donc sur Codex un connecteur ne coûte presque rien tant qu'il n'est pas utilisé.
- **Le MCP de Specrails n'est jamais chargé deux fois.** Si la configuration d'un fournisseur liste aussi le serveur Specrails, il apparaît comme toujours exclu : la mission a déjà le sien.
- **Certaines lignes ne se modifient pas.** Un serveur désactivé dans la configuration du fournisseur reste désactivé ; un serveur ajouté via **Serveurs MCP externes** suit ce réglage ; Kimi charge ses serveurs lui-même.
- **Vos propres serveurs MCP Claude attendent la recherche d'outils.** Les missions Claude ne chargent pas encore les serveurs de `~/.claude.json` : sans chargement d'outils à la demande, un gros serveur (certains ont des centaines d'outils) remplirait le contexte. Ils seront chargés quand Claude pourra rechercher les outils à la demande.
- **Une modification s'applique au tour suivant.** Ce tour reconstruit une fois le cache de prompts du fournisseur ; il coûte donc un peu plus. **Actualiser** relit la configuration des fournisseurs.

## Quelques points à savoir

- **Opérer et Autonome coûtent de l'argent** car ils exécutent de l'IA. L'agent met en avant les actions génératrices de coût avant de les réaliser ; gardez le niveau sur Observer ou Modifier si vous voulez juste regarder et ranger.
- **L'agent couvre toute l'application**, il n'est pas lié au projet que vous avez ouvert — c'est pourquoi il a son propre sélecteur et que son historique n'est pas par projet.
- **Il n'est capable que dans la mesure où le MCP le permet.** Si tout un domaine semble interdit, vérifiez que le serveur MCP est bien activé.
