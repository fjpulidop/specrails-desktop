# Trabalhar com várias missões

Falar com o agente é a forma principal de trabalhar com o Specrails. Esta página explica onde está o chat, como manter várias missões lado a lado e o que uma missão consome.

## Onde está o chat

- **Na Missão** (onde começa), a missão é o chat. Ocupa a janela, e a barra lateral esquerda lista os seus projetos e missões.
- **No Quadro**, o agente espera numa bolha flutuante. Clique nela, ou prima **Cmd+Shift+A** (**Ctrl+Shift+A** no Windows e no Linux), para conversar enquanto olha para o quadro.
- **Noutro dos seus computadores**, num projeto de um perfil na nuvem, pode ler as missões que estão neste e [continuá-las lá](../cloud/2-several-computers.md#continue-here). Só um computador de cada vez escreve numa missão.

## Ver o que uma missão consome

**Consumo**, ao lado da caixa de mensagem, mostra os tokens e o custo da missão, por agente: o agente principal e os seus subagentes. Avisa-o quando a conversa ocupa a maior parte da janela do agente. Quando estiver quase cheia, `/compact` (ou **Recomeçar com um resumo**) inicia uma nova sessão que só conhece um resumo da missão. O seu histórico mantém-se.

## Trabalhar em várias missões lado a lado

- **Abrir uma ao lado de outra.** Arraste uma missão da barra lateral para aquela em que está. Ou clique nela com o botão direito e escolha **Vista dividida**, **Abrir à direita** ou **Abrir abaixo**.
- **Começar uma nova ao lado.** Use a seta ao lado de **Nova missão**: **Abrir à direita**, **Abrir abaixo** ou **Abrir numa nova janela**.
- **Organizá-las.** **Dividir e organizar painéis**, no topo de cada missão, move, troca, maximiza ou fecha um painel. Arraste a linha entre dois painéis para os redimensionar. Fechar um painel nunca para a missão.

## Manter as missões em ordem

- **Renomear:** clique duas vezes no nome na barra lateral.
- **Filtrar:** o ícone ao lado de **Projetos** mostra as missões **Todas**, **Ativas** (a trabalhar neste momento) ou **Arquivadas**.
- **Favoritos:** **Adicionar aos favoritos** mantém uma missão no topo. O seu telemóvel mostra [os mesmos favoritos](../integrations/4-mobile-companion.md).
- **Arquivar** mantém uma missão concluída só de leitura até a **Restaurar**. As missões eliminadas de um projeto ficam 30 dias em **Eliminados recentemente**, dentro do projeto.

Selecione texto numa missão para o reutilizar: **Perguntar sobre isto** (uma pergunta à parte que não é guardada), **Adicionar à missão** ou **Começar uma missão separada**.

## Subagentes {#sub-agents}

Alguns fornecedores dividem uma tarefa por subagentes que trabalham em paralelo. Estão ativos por predefinição, e cada um aumenta o custo. Desative-os em **Definições do projeto ▸ Subagentes**, ou escolha aí, em **Executar subagentes com**, outro fornecedor e modelo para eles.

## Conectores

As missões podem usar os conectores e os servidores MCP que configurou no Claude ou no Codex. Começam ativos, e alguns acrescentam milhares de tokens a cada pedido. **Definições ▸ Fornecedores de IA ▸ Conectores nas missões** lista-os: desative os que não precisa. **Medir tamanhos** estima quanto acrescenta cada um.
