# Orientar-se na app

O Specrails tem dois modos para o mesmo projeto. A Missão, onde começa, é uma conversa com um agente. O Quadro mostra as suas specs e as execuções que as constroem.

## Missão ou Quadro

Mude com **Missão** e **Quadro**, no topo da barra lateral esquerda. Nada se perde: uma spec criada numa missão está no Quadro e uma execução iniciada no Quadro está no painel lateral da missão. Numa instalação nova, o seletor aparece com a sua primeira spec ou o seu primeiro rail; veja [o que aparece, e quando](9-glossary.md#interface-level).

| | Missão | Quadro |
| --- | --- | --- |
| **O que vê** | Uma conversa | Listas de specs e os rails que as executam |
| **Como trabalha** | Diz o que quer; o agente faz ou propõe | Escolhe as specs, põe-nas em rails e lança-as |
| **Ideal para** | Explorar, decidir, alterações pequenas, não saber por onde começar | Planear muitas specs, executar várias ao mesmo tempo |
| **Quem lança as execuções** | O agente, dentro do nível que permitir, ou você | Você |

Uma boa regra: comece pela Missão. Vá para o Quadro quando souber o que construir e quiser organizar ou executar várias specs. Também pode falar com o agente a partir do Quadro: **Cmd+Shift+A** (**Ctrl+Shift+A**) abre aí o chat do agente.

## Missão

Escolha **Nova missão** e escreva o que quer no compositor. Antes de enviar, verifique três coisas:

- **O projeto** em que o agente vai trabalhar, o modelo de IA e o esforço.
- **O nível**: o que o agente pode fazer. Clique nele ou prima **Shift+Tab** para o mudar. Uma instalação nova começa em **Autónomo**.

| Nível | O agente pode |
| --- | --- |
| **Observa** | Apenas ler |
| **Edita** | Criar e alterar coisas que pode desfazer |
| **Opera** | Também lançar execuções de IA, que custam dinheiro |
| **Autónomo** | Também apagar e parar coisas |

- **Começar por um problema**, se não tiver a certeza do que pedir: o agente acorda primeiro consigo o [intent](../missions/6-intent-mode.md).

O **painel lateral** à direita abre o trabalho sem sair da conversa: **Jobs**, **Specs**, **Análises**, **Browser**, **Terminal** e **Ficheiros**. Começa oculto; mostre-o com o botão na extremidade direita da barra de título.

A seguir: [a sua primeira missão](../missions/1-first-mission.md).

## Quadro

O Quadro mostra as [specs](../specs/1-specs-and-the-backlog.md) do projeto e os seus [rails](../pipeline/1-rails-and-jobs.md). Adicione uma spec, arraste-a para um rail e prima executar. O rail constrói-a numa cópia separada do seu código, por isso vários rails podem correr ao mesmo tempo. Quando uma execução termina, o rail pede a sua revisão.

No Quadro, a barra lateral direita tem as páginas do projeto: **Dashboard**, **Jobs**, **Análises**, **Código** e **Definições do projeto**.

## O que os dois modos partilham

- **Barra lateral esquerda**: o seletor de modo, **Loops**, **Plugins** e os seus projetos com as respetivas missões. Cada barra lateral está visível ou oculta. Use os botões nas extremidades da barra de título; arraste o limite de uma barra lateral para a redimensionar.
- **Barra de título**: **Quadro ao vivo**, **Análises de todos os projetos**, **Companion**, **Docs**, **Definições** e as **Pendências**. Com um tema Graphite, um sol ou uma lua alterna entre claro e escuro. Veja [pesquisa, pendências e quadro ao vivo](7-search-inbox-and-live-board.md).
- Os botões **Anterior** e **Avançar** na barra de título levam-no de volta aos sítios por onde passou. Clique com o botão direito num deles para ver uma lista.

Na app nativa, as Definições abrem numa janela própria, e uma [missão](../missions/5-mission-windows.md) também pode abrir. Na Missão, os Loops, os Plugins e os detalhes de um job também.

## A barra de estado

A barra em baixo fica vazia enquanto não houver nada a dizer:

- **Ligação** mostra **A religar…** ou **Sem ligação** só quando a app perde o servidor local.
- **Atualizar** aparece quando há uma versão nova pronta. Veja as [atualizações](../settings/5-updates.md).
- **Uso do plano** mostra o fornecedor mais perto do limite da subscrição: âmbar a partir de 80 %, vermelho a partir de 90 %. Clique para ver os detalhes.
- **Recursos da app** aparece enquanto há trabalho a correr: CPU, memória e processos. Na app nativa, **Manter o computador ativo** também está aqui.
- O **botão do terminal** abre o [terminal do projeto](../insights/2-the-integrated-terminal.md).

## Atalhos de teclado {#shortcuts}

Prima **?** para ver a lista completa; a sua caixa de pesquisa também pesquisa este guia. No Windows e no Linux, use **Ctrl** em vez de **Cmd** e **Alt** em vez de **Option**, a menos que a tabela diga outra coisa.

| Teclas | O que faz |
| --- | --- |
| **Cmd+K** | Pesquisar e executar ações |
| **Cmd+B**, **Option+Cmd+B** | Mostrar ou ocultar a barra lateral esquerda ou direita |
| **Cmd+J** | Mostrar ou ocultar o terminal |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Pendências |
| **Cmd+Shift+B** | Quadro ao vivo |
| **Option+Cmd+1** a **9** | Mudar de projeto |
| **Cmd+[**, **Cmd+]** (também **Alt+←**, **Alt+→**) | Anterior, seguinte |
| **Cmd+Z** | Desfazer a última alteração |

Numa missão:

| Teclas | O que faz |
| --- | --- |
| **Shift+Tab** | Mudar o nível do agente |
| **↑** | Repetir o último pedido, a partir de um compositor vazio |
| **Option+R** | Ir para a faixa de execução da missão |
| **P**, **H** | Pausar o Intent ou passá-lo a um rail, com a faixa de execução em foco |
| **Option+Cmd+[**, **Option+Cmd+]** | Mudar entre painéis divididos |
| **Cmd+Shift+Enter** | Maximizar ou restaurar um painel |

No Quadro:

| Teclas | O que faz |
| --- | --- |
| **Cmd+1** a **5** | Dashboard, Jobs, Análises, Agentes, Código |
| **Cmd+Shift+A** | Chat do agente |
| **X** | Selecionar a spec em foco |
| **M** | Mover a spec em foco para um estado ou um rail |
| **Cmd+A** | Selecionar todas as specs da coluna |
