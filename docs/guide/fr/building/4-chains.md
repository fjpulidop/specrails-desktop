# Chaînes

Une chaîne est un ensemble de Specs enregistrées, dans un ordre donné, lancées d'un coup. Elles sont construites l'une après l'autre sur une seule branche et se terminent par une seule pull request, avec une section par Spec.

## Créer une chaîne

- **À partir d'un plan.** Dans une mission, l'agent peut présenter plusieurs Intents dans l'ordre. Une fois qu'ils sont tous enregistrés, le plan est prêt à être lancé comme chaîne.
- **À la main.** Sur une Spec enregistrée, choisissez **Ajouter à une chaîne…**, puis choisissez une **Chaîne** ou une **Nouvelle chaîne** avec son nom.

Les chaînes s'affichent au-dessus des [rails](1-live-or-alone.md#rails-list), chacune sous forme de carte : ses Specs dans l'ordre, combien sont terminées et où elle en est (**Prête à lancer**, **En cours**, **En attente de ses vérifications**, **Une Spec s’est arrêtée**, **En pause** ou **Terminée**). Chaque Spec indique sa place, par exemple **2/3**, et celle qui attend indique **Attend #12**.

Sur la carte, vous pouvez la **Renommer**, **Monter** ou **Descendre** une Spec, **Retirer de la chaîne** une Spec, ou **Dissoudre** la chaîne : ses Specs restent telles quelles, chacune de son côté.

## La lancer

**Lancer…** ouvre une seule feuille avec les règles de chaque Spec qui n'a pas encore démarré. Il n'y a pas de limite pour toute la chaîne : chaque Spec a la sienne. Ensuite :

- Chaque Spec est construite seule par un nouvel agent qui ne reçoit que cette Spec, dans sa propre conversation.
- La suivante démarre quand la précédente est livrée et que ses vérifications passent (ou qu'elle n'en a pas). Elle n'attend pas que vous fusionniez.
- Toutes partagent le même checkout et la même branche, donc rien n'est réinstallé entre elles. Ce qu'une Spec a laissé sans commit est mis de côté sur une branche à part avant que la suivante ne démarre.
- Chaque Spec passe sa propre porte : ses preuves, une vérification de tout, et une revue de ce qu'elle a modifié.

## Quand quelque chose bloque

- **Une Spec s'arrête** : celles qui la suivent attendent ; une chaîne n'en saute jamais une. Reprenez-la ou relancez-la ; une fois qu'elle est livrée, la chaîne continue d'elle-même. Abandonnez-la et son travail est mis de côté sur sa propre branche ; la chaîne reprend là où elle en était.
- **Mettre en pause** empêche de nouvelles Specs de démarrer. Celle qui est déjà au travail continue. **Relancer** fait repartir la chaîne.
- Écrire dans la conversation de la Spec en construction la fait passer en direct, comme toujours ; la chaîne l'attend.

Les Specs de la chaîne se ferment toutes seules quand sa pull request est fusionnée.
