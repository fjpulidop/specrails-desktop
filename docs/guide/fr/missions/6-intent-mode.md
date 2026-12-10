# Intent : dites le problème, pas la solution {#intent-mode}

**Intent** est la façon dont le travail démarre dans Specrails. Vous décrivez le problème et le résultat voulu ; Specrails en déduit la spec et vous la relisez.

## L'intent

Un intent comporte six parties, et aucune n'est la solution :

| Partie | Ce qu'on y met |
| --- | --- |
| **Problème** | Ce qui ne va pas aujourd'hui, pour qui, et quand cela fait mal |
| **Résultat recherché** | Ce qui est vrai une fois le problème résolu |
| **Comment nous le saurons** | Des signes observables ; ils deviennent les critères d'acceptation |
| **Qui et quoi est concerné** | Des personnes, des écrans ou des systèmes |
| **Contraintes** | Les limites que toute solution doit respecter |
| **Questions ouvertes** | Ce que personne ne sait encore |

Si vous nommez une solution (« ajouter un cache Redis »), l'intent garde ce à quoi elle sert (« l'API répond en moins de 200 ms »). Votre solution devient une contrainte si vous l'exigez, ou une question ouverte si ce n'est qu'une option.

## D'où vient un intent

- **Dans une mission.** L'agent vous interroge et affiche une carte **Intent**. Si votre demande peut se lire de deux façons, choisissez-en une avec **Répondre avec ceci**. Répondez à chaque question ouverte de la carte avec **Répondre ici**, puis envoyez toutes les réponses ensemble avec le bouton en bas. Une fois l'accord obtenu, la carte indique **Convenu**. Pour sauter cette étape dans une mission, envoyez `#noframe` ; `#frame` la rétablit.
- **Dans Add spec.** Décrivez le problème et appuyez sur **Écrire l'intent et une spec**.
- **Sur n'importe quelle spec.** L'intent figure au-dessus de la description ; une spec qui n'en a pas propose **Ajouter un intent**.

Tout agent qui travaille sur la spec lit d'abord l'intent.

## Explorer ou Déléguer

Un intent convenu propose deux façons de continuer :

- **Explorer** le construit avec un agent, et la spec vient de ce que vous avez construit. À utiliser quand la forme est encore floue, ou quand vous avez besoin de la voir.
- **Déléguer** demande à l'agent d'écrire la spec que vous relirez, puis un rail la construit avec [Implement](../pipeline/1-rails-and-jobs.md). À utiliser quand vous savez déjà ce que vous voulez.

## Démarrer une session Intent

Choisissez **Explorer**, puis **Commencer à explorer**. Specrails crée une copie séparée du projet sur sa propre branche, où l'agent peut écrire du code. Votre branche principale n'est pas touchée. Une spec étiquetée **En Intent** apparaît sur le tableau ; cliquez sur l'étiquette pour revenir à la mission.

Vous pouvez aussi explorer une spec qui existe déjà : choisissez **Explorer avec l'agent** dans son menu. Une fois livrée, la spec est réécrite à partir de ce qui a été construit et son texte d'origine est conservé en commentaire.

## Garder la main pendant la construction

Une barre au-dessus de la zone de message montre l'état de l'Intent. Ouvrez-la pour voir la branche, les fichiers modifiés et le coût réel jusqu'ici.

- **Voir les modifications** liste chaque fichier modifié.
- **Mettre l'Intent en pause** arrête l'agent et garde tout. **Reprendre l'Intent** continue, même après un redémarrage de l'application.
- **Abandonner** supprime la copie, sa branche et la spec créée pour elle, après votre confirmation. Une spec qui existait avant revient à son état d'origine.
- **Écrivez à tout moment** pour interrompre l'agent et le rediriger.
- **Aperçu** ouvre votre application quand l'agent l'a démarrée. Demandez-lui de la démarrer s'il ne l'a pas proposé.

Si la copie de l'Intent disparaît, la barre indique qu'il faut l'examiner. **Fermer cet Intent** quitte Intent et garde sa branche.

Une mission n'a qu'un Intent à la fois. En dehors d'Intent, l'agent d'une mission n'écrit pas dans votre code.

## Travailler sur plusieurs dépôts

Un Intent peut modifier plusieurs dépôts. La carte les nomme, et l'agent peut en ajouter un autre quand il en a besoin. Chaque dépôt reçoit sa propre copie, toutes sur le même nom de branche, et sa propre pull request à la remise. Si l'un dépend d'un autre, Specrails enregistre l'ordre dans lequel les fusionner.

Voir [un projet, plusieurs dépôts](../getting-started/6-multiple-repositories.md).

## Remettre {#intent-hand-off}

Quand le résultat vous convient, appuyez sur **Remettre**. C'est disponible dès qu'au moins un fichier a changé. La carte **Transformer cet Intent en PR relue** s'ouvre avec un rail, un moteur et un modèle déjà choisis ; **Changer la méthode** vous permet d'en choisir d'autres. Appuyez sur **Lancer**, ou sur **Pas encore** pour revenir.

Le rail alors :

1. Écrit la spec à partir de ce que vous avez construit.
2. Lance les vérifications du projet.
3. Relit le changement, et corrige ce que les vérifications ou le relecteur ont signalé.
4. Range la spec terminée et prépare la livraison.

Le résultat apparaît dans la mission sous forme d'une livraison à [relire](3-review-and-delivery.md). Avec plusieurs dépôts, il y a une remise et une pull request pour chacun.

S'il s'arrête avant la livraison, votre travail est en sécurité. Utilisez **Revenir dans Intent** pour continuer avec l'agent, qui reçoit ce qui s'est mal passé, ou **Relancer** pour réessayer. L'exécution peut aussi [vous poser une question](3-review-and-delivery.md#run-questions), par exemple s'il faut garder un changement que personne n'a demandé.

## Vérifications avant la revue {#checks}

Le changement n'arrive chez le relecteur qu'une fois les vérifications passées. Specrails lance les commandes de **Paramètres du projet ▸ Commandes de vérification** ou, s'il n'y en a pas, les vérifications qu'il trouve dans le dépôt, plus celles que le changement propose lui-même.

Si une vérification ne peut pas tourner sur cet ordinateur (un outil manque, ou un registre privé refuse l'accès), l'exécution s'arrête ou vous demande quoi faire. Si votre CI lance cette vérification, ouvrez **Changer la méthode** avant de lancer et activez **Laisser la vérification à la CI si une vérification ne peut pas tourner ici**. L'exécution continue alors, le dossier et la pull request indiquent **Non vérifié localement**, et vous devez consulter la CI avant de fusionner. Les vérifications qui peuvent tourner doivent toujours passer.

## Jira

Un intent n'est jamais envoyé à Jira, et rien n'arrive dans Jira pendant que vous explorez. Dans un projet connecté à [Jira](../integrations/3-jira-integration.md), le ticket est créé quand la livraison arrive en revue.

## Si vous ne pouvez pas démarrer

Si **Commencer à explorer** est désactivé, la carte dit ce qui manque. Mettez à jour Specrails Core dans **Paramètres ▸ Mises à jour** s'il en demande une plus récente.
