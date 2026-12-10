# Falar com o agente

Falar com o agente é a principal forma de trabalhar com o Specrails. Cada conversa é uma **missão**: diz o que quer e o agente lê o seu projeto, escreve specs, lança trabalho e traz-lhe as decisões.

## Onde está a conversa

- **Na Missão** (onde começa), a missão é a conversa. Ocupa a janela e a barra lateral esquerda lista os seus projetos e missões.
- **No Quadro**, o agente espera numa bolha flutuante. Clique nela, ou prima **Cmd+Shift+A** (**Ctrl+Shift+A** no Windows e no Linux), para falar enquanto olha para o quadro.

## Pedir algo

Descreva o resultado que quer e os limites. Escreva `@` para acrescentar um ficheiro, um rail ou outro contexto, e `#` para acrescentar uma spec. Os números de specs e os ids de execuções nas respostas são ligações.

Para construir uma alteração em conjunto com o agente, comece pelo problema: veja o [Intent](../missions/6-intent-mode.md).

Se o agente estiver ocupado, a sua mensagem espera pela vez. Pode editá-la, apagá-la ou usar **Orientar** para a entregar sem parar o agente. Veja a [orientação](../missions/2-steering-and-receipts.md).

## Escolher o que o agente pode fazer

O nível ao lado da caixa de mensagem define o limite. Prima **Shift+Tab** para o mudar. Cada nível inclui os anteriores:

| Nível | O que pode fazer |
| --- | --- |
| **Observa** | Só ler; nada muda |
| **Edita** | Criar e editar specs e definições |
| **Opera** | Lançar trabalho de IA que custa dinheiro |
| **Autónomo** | Apagar e parar coisas |

As missões começam em **Autónomo** até escolher outro nível; depois disso, o Specrails memoriza a sua escolha. Subir para **Autónomo** pede confirmação. Se uma ação precisar de um nível superior, o agente pára e diz qual.

## Acompanhar o trabalho

O **Plano** mostra a lista de tarefas do agente à medida que avança. Quando ele lança uma execução, uma faixa por cima da caixa de mensagem mostra o que a execução está a fazer, o tempo e o custo até agora, e oferece o que precisa de si. Clique na faixa para ver a execução inteira.

## Ver quão cheio está o contexto

O pequeno anel ao lado da caixa de mensagem mostra quanto da missão a IA ainda tem à vista. Clique nele para ver os valores. Quando está quase cheio, **Recomeçar com um resumo** inicia uma sessão nova que só conhece um resumo da missão. O seu histórico mantém-se.

## Trabalhar em várias missões lado a lado

- **Abrir uma ao lado de outra.** Arraste uma missão da barra lateral para a missão em que está. Ou clique nela com o botão direito e escolha **Vista dividida**, **Abrir à direita** ou **Abrir abaixo**.
- **Começar uma nova ao lado.** Use a seta junto a **Nova missão**: **Abrir à direita**, **Abrir abaixo** ou **Abrir numa nova janela**.
- **Organizá-las.** **Dividir e organizar painéis**, no topo de cada missão, move, troca, maximiza ou fecha um painel. Arraste a linha entre dois painéis para os redimensionar. Fechar um painel nunca pára a missão.

## Manter as missões em ordem

- **Renomear:** faça duplo clique no nome na barra lateral.
- **Filtrar:** o ícone junto a **Projetos** mostra as missões **Todas**, **Ativas** (a trabalhar neste momento) ou **Arquivadas**.
- **Favoritas:** **Adicionar aos favoritos** mantém uma missão no topo. O seu telemóvel mostra [as mesmas favoritas](4-mobile-companion.md).
- **Arquivar** mantém uma missão terminada só de leitura até a **Restaurar**. As missões apagadas ficam em **Eliminados recentemente** durante 30 dias.

Selecione texto numa missão para o reutilizar: **Perguntar sobre isto** (uma pergunta à parte, que não fica guardada), **Adicionar à missão** ou **Começar uma missão separada**.

## Subagentes

Alguns fornecedores dividem uma tarefa por subagentes que trabalham em paralelo. Estão ativos por omissão e cada um aumenta o custo. Desative-os em **Definições do projeto ▸ Subagentes** ou escolha aí, em **Executar subagentes com**, outro fornecedor e modelo para eles.

## Conectores

As missões podem usar os conectores e os servidores MCP que configurou no Claude ou no Codex. Começam ativos e alguns acrescentam milhares de tokens a cada pedido. **Definições ▸ Fornecedores de IA ▸ Conectores nas missões** lista-os: desative os de que não precisa. **Medir tamanhos** estima quanto cada um acrescenta.
