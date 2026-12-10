# A sua primeira missão

Uma missão é uma conversa com um agente sobre o seu projeto. Diga o que quer alcançar; o agente analisa o projeto, acorda consigo o que construir e trata de o construir.

## Dar ao agente um briefing útil

Escolha primeiro o projeto e depois descreva o resultado. Por exemplo: «Adiciona a recuperação de palavra-passe. Verifica a API e o frontend e acorda comigo o que conta como concluído antes de construíres seja o que for.» Mencione os limites, o comportamento existente e como vai avaliar o resultado.

O agente começa por perguntar sobre os utilizadores, os limites e como vai saber que funcionou. Depois mostra um cartão [Intent](6-intent-mode.md) para o acordar. O atalho **Começar por um problema**, no início da missão, inicia essa entrevista.

Na caixa de mensagem:

- **@** refere um projeto, uma spec ou uma missão. Se o projeto tiver vários repositórios, confirme o nome do repositório quando houver ficheiros com o mesmo nome.
- **#** refere um job, uma execução ou um ID, e também specs.
- **/** mostra as ações do sítio onde está.
- **+** anexa ficheiros ou uma captura do browser. Nunca anexe palavras-passe nem chaves.

## Escolher o que o agente pode fazer {#permission-levels}

A caixa de mensagem mostra o nível de permissão da missão. **As missões novas começam em Autónomo**, o nível mais alto, até escolher outro.

| Nível | O que o agente pode fazer sozinho |
| --- | --- |
| **Observa** | Só ler. Nada muda |
| **Edita** | Também criar e editar coisas que pode desfazer, como specs |
| **Opera** | Também lançar trabalho de IA, que custa dinheiro |
| **Autónomo** | Também apagar coisas e parar processos, o que não pode desfazer |

Clique no nível, ou prima **Shift+Tab** na caixa de mensagem, para passar ao seguinte. Subir para Autónomo pede confirmação com **Mudar para Autónomo**; prima **Shift+Tab** outra vez para voltar a **Observa**. Pode mudá-lo a qualquer momento, e o nível que escolher passa a ser o nível inicial das suas próximas missões.

Se o agente precisar de mais do que o nível permite, pede-lhe que o suba. Seja qual for o nível, o agente só escreve código numa [sessão Intent](6-intent-mode.md) ou num rail, nunca diretamente na pasta do seu projeto.

## Da conversa ao trabalho

Depois de acordado o intent, escolha como continuar:

- **Explorar** constrói-o com o agente numa sessão Intent isolada.
- **Delegar** pede ao agente que escreva a spec para a rever, e um rail constrói-a. O agente entrega-lhe um cartão de lançamento com o rail, o motor, o modelo e o loop já preenchidos; ajuste-o e prima **Lançar**.

Acompanhe os passos por cima da caixa de mensagem. Quando o trabalho estiver pronto, aparece um cartão de entrega. O agente dizer «feito» não é o fim: veja o que foi verificado e decida.

Enquanto o agente trabalha, enviar uma mensagem coloca-a em fila para o turno seguinte. Para corrigir o agente já, use **Orientar** na mensagem em espera. **Parar** termina o turno.

A seguir: [orientar um agente em execução](2-steering-and-receipts.md) e depois [rever a entrega](3-review-and-delivery.md).
