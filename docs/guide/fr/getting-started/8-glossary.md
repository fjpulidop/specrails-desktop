# Glossaire {#glossary}

Vous venez de Claude Code ou de Codex ? Specrails garde votre façon de travailler, une conversation avec un agent à propos de votre dépôt, et ajoute quelques mots autour. Chacun correspond à quelque chose que vous connaissez déjà.

| Specrails | Dans votre CLI | Ce que Specrails ajoute |
| --- | --- | --- |
| Mission | Votre chat | Gardée par projet, avec son historique et les Specs qu'elle a définies |
| Intent | Ce que vous dites à l'agent avant qu'il commence | Mis par écrit sur une carte, avec ce qui sera vrai quand ce sera terminé, et lu d'un œil neuf avant d'être construit |
| Spec | Le prompt que vous colleriez | Enregistrée, avec des critères qui demandent chacun une preuve avant la livraison |
| Rail | Une session que vous laissez tourner | L'agent construit une Spec seul, dans le respect de ses règles, jusqu'à la livrer |
| Chaîne | Plusieurs sessions l'une après l'autre | Des Specs construites dans l'ordre sur une seule branche, qui se terminent par une seule pull request |
| Tableau | Votre liste de tâches | Chaque Spec avec son état, et les rails qui les construisent |
| [Profil dans le cloud](../cloud/1-profiles.md) | Ce que vous copiez à la main sur votre autre ordinateur | Les mêmes projets, Specs et missions sur tous vos ordinateurs, et sur votre téléphone |

## Mission {#mission}

Une mission est votre chat : une conversation avec un agent, rattachée à un projet, comme dans Claude Code ou Codex. Vous choisissez le fournisseur, le modèle et l'effort. L'agent lit votre dépôt et répond avec vos mots. Une mission garde tout son historique, vous pouvez donc y revenir. Voir [votre première mission](../missions/1-first-mission.md).

## Intent {#intent}

Un Intent est ce que vous voulez, mis par écrit avant que quoi que ce soit ne soit construit : ce qui sera vrai quand ce sera terminé, comment chaque chose se vérifie et ce qui a été décidé pour vous. L'agent l'écrit après avoir regardé votre projet ; vous répondez à ce que vous seul pouvez décider et vous dites oui une seule fois. Auto Check le lit d'abord, pour s'assurer que quelqu'un qui n'a jamais vu la conversation pourrait le construire. Avec votre oui, il devient une Spec. Voir [de l'Intent à la Spec](../missions/2-from-intent-to-spec.md).

## Spec {#spec}

Une Spec est un Intent enregistré : quoi construire et pourquoi, jamais comment. Ses critères ne changent que par amendement. Pendant qu'elle est construite, elle accumule des décisions, des preuves, des vérifications et des revues, et sa livraison se termine par une pull request. Voir [les Specs et le Tableau](../specs/1-specs-and-the-board.md).

## Rail {#rail}

Un rail est une Spec construite seule : le même agent et la même conversation, sans personne présent. Un superviseur fait avancer l'agent et le tient aux règles de la Spec : une limite de temps et de dépenses, les vérifications du projet et quelques autres. Vous pouvez laisser plusieurs rails travailler la nuit et regarder le matin ce qu'ils ont livré, dans l'application ou sur votre téléphone. Écrivez dans sa conversation et il continue en direct, avec vous. Voir [en direct ou seul](../building/1-live-or-alone.md).

## Chaîne {#chain}

Une chaîne est un ensemble de Specs enregistrées, construites l'une après l'autre, sur une seule branche, et qui se termine par une seule pull request. La suivante démarre quand la précédente est livrée et que ses vérifications passent. Voir [les chaînes](../building/4-chains.md).

## Tableau {#board}

Le Tableau montre vos Specs, chacune avec son état, et les rails qui les construisent. Mission sert à discuter ; le Tableau, à tout voir d'un coup. Passez de l'un à l'autre en haut de la barre latérale. Voir [repérez-vous](5-the-dashboard-tour.md).

## Ce qui apparaît, et quand {#interface-level}

Une nouvelle installation commence comme un chat : une mission avec votre dépôt, comme dans votre CLI. Le reste apparaît quand il devient utile :

- **Les Specs** : dès qu'une Spec ou une chaîne de Specs existe.
- **Les rails** : dès qu'une Spec est construite seule sur un rail.
- **Le Tableau** : avec l'un ou l'autre.

Ouvrir l'un d'eux une fois le garde visible. Pour tout voir tout de suite, choisissez **Tout afficher** en bas de la barre latérale, ou **Paramètres ▸ Apparence ▸ Interface ▸ Tout afficher**. Une installation déjà utilisée garde l'interface complète. Les clients MCP peuvent modifier le même paramètre avec `specrails_settings` (section `interface`).

Les notes « Vous venez de Claude Code ou de Codex ? » s'affichent une fois chacune, la première fois que vous rencontrez une notion. **Réafficher les conseils**, dans les mêmes paramètres, les fait revenir.
