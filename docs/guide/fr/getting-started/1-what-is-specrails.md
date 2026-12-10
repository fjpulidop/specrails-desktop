# Découvrir Specrails

Specrails est une application qui transforme une idée de logiciel en spec précise, en implémentation et en livraison que vous pouvez relire. Vous commencez dans Mission, où vous travaillez en discutant avec un agent. Le Tableau montre le même projet sous forme de specs et de rails. Voir [Mission et Tableau](5-the-dashboard-tour.md).

## Votre premier parcours

1. Installez l'application et connectez-vous à un fournisseur d'IA.
2. Essayez le [projet exemple](3-try-the-sample-project.md), [ajoutez votre propre projet](4-adding-your-first-project.md) ou [créez un nouveau produit](8-create-a-new-product.md) à partir d'une idée.
3. Ouvrez une mission et décrivez le problème. L'agent convient avec vous d'un [intent](../missions/6-intent-mode.md) avant d'écrire une spec.
4. Explorez le changement avec l'agent, ou déléguez la spec à un rail et suivez ses preuves.
5. Examinez chaque dépôt concerné avant d'accepter sa livraison.

Une mission peut explorer, examiner des fichiers, piloter le navigateur et superviser des processus, en plus d'implémenter. Une spec consigne ce qui doit changer ; un loop définit comment le travail se déroule. Ce sont deux décisions distinctes.

## Ce qui s'exécute où

Specrails est une seule application. Desktop inclut son moteur, **Specrails Core** : quand vous ajoutez un projet, Desktop utilise Core pour préparer les fichiers de workflow dont votre fournisseur a besoin, et le loop Implement intégré s'appuie sur Core pour planifier, développer, vérifier et relire le changement avant de rendre le résultat à Desktop. Desktop gère tout le reste : missions, Tableau, worktrees, commits, pull requests et historique.

Desktop et Core passent par une CLI de code que vous installez et à laquelle vous vous connectez (comme Claude Code ou Codex CLI), ou par un moteur local compatible OpenAI que vous connectez. Un historique de projet local ne signifie pas que les appels aux modèles restent sur votre machine : les appels au fournisseur et les intégrations configurées peuvent envoyer du contexte et entraîner des frais.

## Core est intégré à Desktop

Core n'est pas un produit à part. Vous ne l'installez pas, ne le lancez pas depuis un terminal et ne l'ajoutez pas à vos dépôts. Desktop en inclut une version testée ; **Paramètres ▸ Mises à jour ▸ Specrails Core** affiche la version utilisée et applique les mises à jour de Core à tous vos projets. Voir les [mises à jour](../settings/5-updates.md).

Ce guide décrit le workflow actuel du produit. Vérifiez votre version installée et les [notes de version](https://github.com/fjpulidop/specrails-desktop/releases) si une commande n'est pas disponible.

Continuez avec [l'installation](2-installing-and-first-run.md) ou [votre première mission](../missions/1-first-mission.md).
