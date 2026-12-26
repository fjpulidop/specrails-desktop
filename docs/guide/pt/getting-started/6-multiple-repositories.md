# Um projeto, vários repositórios

Use uma só Spec quando uma alteração atravessa os limites entre repositórios, como um endpoint de uma API e o cliente que o consome.

## Definir os limites

Adicione os repositórios ao mesmo projeto em **Definições do projeto ▸ Geral ▸ Repositórios e pastas**, dê-lhes nome e escolha o branch de integração de cada um, por exemplo `staging`. Os branches de uma Spec partem dele, e os seus pull requests vão para ele.

## Dizer onde vai a alteração

Num projeto com vários repositórios, um Intent diz quais altera, e o agente pode acrescentar outro quando precisa dele. Verifique-os antes de guardar a Spec. O mesmo caminho em dois repositórios não é o mesmo ficheiro.

## Construir e entregar

Quando a Spec é construída, cada repositório tem a sua própria cópia, todas com o mesmo nome de branch. A verificação executa as verificações próprias de cada repositório. A entrega abre um pull request por repositório. Veja [cópias de trabalho e portas](../building/5-checkouts-and-ports.md).

O Git não consegue fazer de repositórios separados uma só alteração atómica. Integre os pull requests pela ordem em que dependem uns dos outros, e não assuma que um repositório a verde significa que a alteração inteira está integrada.

Desligar um repositório do projeto nunca apaga os seus ficheiros locais.
