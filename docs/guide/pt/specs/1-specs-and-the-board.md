# As Specs e o Quadro {#specs-backlog}

Uma Spec é o acordo para uma alteração: o problema, o resultado e os critérios de aceitação. As Specs do seu projeto formam uma só lista, partilhada pelas missões e pelo Quadro.

## De onde vem uma Spec

Cada Spec nasce de uma conversa. **Nova Spec** no Quadro (**⌘↵**) abre uma missão nova no projeto; o agente escreve o [Intent](../missions/2-from-intent-to-spec.md), e o seu sim guarda-o. Um Intent que espera pelo seu sim já aparece no Quadro.

## O seu estado

Cada cartão mostra o estado da sua Spec:

| Estado | O que significa |
| --- | --- |
| **Intent** | Espera pelo seu sim |
| **Guardada** | Pronta para construir |
| **Em construção** | Um agente constrói-a consigo. A que ele constrói sozinho mostra o estado do seu [rail](../building/1-live-or-alone.md#rails-list), como **A trabalhar sozinho** |
| **Parada** | Construída sozinha, parou; o cartão diz que regra a parou |
| **Entregue** | O seu pull request está aberto |
| **Fechada** | O seu trabalho está integrado: o pull request foi integrado, ou fechou-a |
| **Descartada** | Posta de lado; pode ser restaurada |

Uma Spec numa [cadeia](../building/4-chains.md) mostra o seu lugar nela, como **2/3**. Escolha um estado por cima do quadro para ver só essas Specs.

Um cartão segue a sua Spec. Mover um cartão à mão só move a Spec quando isso faz sentido: para descartada, ou para fechada quando está entregue. As outras mudanças são recusadas, porque uma Spec muda de estado à medida que é construída.

## Abrir uma Spec

Clique num cartão para ler a Spec como um documento: o problema, o resultado e os critérios, as decisões e as emendas, a prova de cada critério, as constatações da revisão, as regras que teve, o seu pull request e uma ligação para a sua conversa. Veja [por dentro de uma Spec](2-inside-a-spec.md).

## Organizar o quadro

Pesquise por título, número ou etiqueta, restrinja a lista com **Filtros** e guarde a disposição com **Vistas**.

Para agir sobre várias Specs de uma vez, selecione-as com `x`, Ctrl/Cmd+clique ou Shift+clique. Uma barra permite etiquetá-las, definir-lhes a prioridade ou apagá-las.

## Eliminados recentemente {#recently-deleted}

Apagar ou mudar a etiqueta de uma Spec acontece de imediato, sem confirmação. Aparece uma mensagem **Desfazer** durante alguns segundos, e **Cmd/Ctrl+Z** faz o mesmo.

Uma Spec ou missão apagada fica em **Definições do projeto ▸ Eliminados recentemente** durante 30 dias. Aí pode restaurá-la ou apagá-la de vez. Se apagar uma Spec que está em construção, a construção para. A sua cadeia continua sem ela e volta a tê-la no seu lugar se a restaurar. Apagar não é descartar: uma Spec descartada continua no Quadro, com o seu trabalho.
