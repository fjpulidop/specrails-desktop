# Qu'est-ce que Specrails

Specrails transforme ce que vous voulez en un changement que vous pouvez vérifier. Vous parlez avec un agent dans une **mission** jusqu'à ce que ce que vous voulez soit clair, vous l'enregistrez comme **Spec**, et un agent la construit dans sa propre copie de votre code jusqu'à la livrer sous forme de pull request.

## Le parcours d'un changement

1. **Parler.** Ouvrez une mission et dites ce que vous voulez. L'agent lit votre projet et demande ce dont il a besoin. Voir [votre première mission](../missions/1-first-mission.md).
2. **Définir.** L'agent met votre demande par écrit sous forme d'**Intent** : ce qui sera vrai quand ce sera terminé, et comment chaque chose se vérifie. Vous répondez à ce que vous seul pouvez décider et vous dites oui une seule fois : il devient une **Spec**. Voir [de l'Intent à la Spec](../missions/2-from-intent-to-spec.md).
3. **Construire.** Un agent construit la Spec sur sa propre branche, dans son propre checkout : **en direct**, avec vous dans la conversation, ou **seul, sur un rail**, dans le respect des règles que vous fixez. Voir [en direct ou seul](../building/1-live-or-alone.md).
4. **Livrer.** L'agent prouve chaque critère, Specrails exécute les vérifications du projet, un autre agent relit le changement, et le travail est livré sous forme de pull request en brouillon. Voir [vérification, revue et livraison](../building/3-verification-review-and-delivery.md).
5. **Décider.** Vous fusionnez la pull request, ou vous fermez ou abandonnez la Spec. Ce qui vous attend s'affiche dans [À traiter](7-the-inbox.md).

L'agent travaille dans son propre checkout, jamais dans le dossier de votre projet, et rien n'arrive sur votre branche principale si vous ne le fusionnez pas.

## Ce qui tourne où

Specrails est une seule application. Elle passe par une CLI de code que vous installez et à laquelle vous vous connectez (Claude Code, Codex, Gemini ou Kimi) ou par un moteur local que vous connectez. Son moteur, **Specrails Core**, est intégré : vous ne l'installez jamais et ne l'ajoutez jamais à vos dépôts. **Paramètres ▸ Mises à jour ▸ Specrails Core** indique la version utilisée. Voir les [mises à jour](../settings/5-updates.md).

Vos projets, missions et Specs sont conservés sur votre ordinateur. Les appels aux modèles partent vers le fournisseur que vous choisissez et peuvent coûter de l'argent. Voir [où vivent vos données](../settings/4-where-your-data-lives.md).

Si vous travaillez sur plusieurs ordinateurs, un [profil dans le cloud](../cloud/1-profiles.md) garde à jour sur chacun d'eux les projets que vous choisissez, chiffrés, et vous les montre sur votre téléphone.

Continuez avec l'[installation](2-installing-and-first-run.md).
