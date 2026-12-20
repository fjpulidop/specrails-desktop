# Checkouts et ports

Une Spec est construite dans un checkout à elle : un worktree Git pour chaque dépôt qu'elle modifie, tous sur la même branche, gardés en dehors du dossier de votre projet. Votre propre dossier et votre branche restent intacts, donc plusieurs Specs peuvent être construites en même temps.

## Branches

Chaque checkout part de la branche d'intégration du dépôt (**Paramètres du projet ▸ Branche**, ou celle de chaque dépôt dans **Général**). Reconstruire la Spec, ou la relancer, continue dans les mêmes checkouts. Une [chaîne](4-chains.md) utilise un seul checkout et une seule branche pour toutes ses Specs.

Specrails ne laisse aucun de ses propres fichiers dans le checkout, et seul Specrails y commite et pousse.

## Ports {#ports}

Deux Specs construites en même temps chercheraient toutes deux à utiliser le même port en démarrant un serveur ou en lançant des tests de bout en bout. Le checkout de chaque Spec reçoit donc son propre petit bloc de ports : chaque processus démarré là reçoit `PORT` (sauf s'il définit le sien) et `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` et `SPECRAILS_RUN_PORT_RANGE_END`. Faites lire `PORT` à votre serveur de développement et à votre configuration de tests, et ils n'entreront pas en conflit. La vue des [processus en arrière-plan](../insights/4-background-processes.md) montre ce que chacun sert.

## Quand une Spec est terminée

Quand une Spec est fermée ou abandonnée, les processus que sa construction a laissés tourner sont arrêtés. Un jour plus tard, ses checkouts sont retirés du disque. Rien n'est perdu :

- Ce que personne n'a commité est d'abord mis de côté sur une branche à part.
- La branche de la Spec reste.
- Restaurer la Spec et la reconstruire remet les checkouts en place là où était son travail.

Un checkout dont une autre Spec a encore besoin, comme celui d'une chaîne qui n'est pas terminée, est conservé.
