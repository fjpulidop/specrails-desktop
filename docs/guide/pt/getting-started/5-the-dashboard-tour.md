# Orientar-se na app

O Specrails tem dois modos para o mesmo projeto. A Missão, onde começa, é uma conversa com um agente. O Quadro mostra as suas Specs e os rails que as constroem.

## Missão ou Quadro

Mude com **Missão** e **Quadro**, no topo da barra lateral esquerda. Nada se perde: uma Spec guardada numa missão está no Quadro, e uma Spec lançada a partir do Quadro abre a sua própria conversa. Numa instalação nova, o seletor aparece com a sua primeira Spec; veja [o que aparece, e quando](8-glossary.md#interface-level).

| | Missão | Quadro |
| --- | --- | --- |
| **O que vê** | Uma conversa | As suas Specs e os rails que as constroem |
| **Como trabalha** | Diz o que quer; o agente define-o consigo e constrói-o | Vê todas as Specs de uma vez, lança-as, encadeia-as e acompanha-as |
| **Ideal para** | Explorar, decidir, construir com o agente | Ver tudo, deixar várias Specs a ser construídas ao mesmo tempo |

Uma boa regra: comece pela Missão. Vá para o Quadro para ver em que ponto está cada Spec.

## Missão

Escolha **Nova missão**, escolha o projeto, o modelo de IA e o esforço, e escreva o que quer. Veja [a sua primeira missão](../missions/1-first-mission.md).

O **painel lateral** à direita abre o trabalho sem sair da conversa: **Rails**, **Specs**, **Estatísticas**, **Navegador**, **Terminal** e **Ficheiros**. Começa oculto; mostre-o com o botão na extremidade direita da barra de título.

## Quadro

O Quadro mostra as [Specs](../specs/1-specs-and-the-board.md) do projeto, cada cartão com o estado da sua Spec. Ao lado, os [rails](../building/1-live-or-alone.md#rails-list) listam as Specs que o agente está a construir sozinho, com as [cadeias](../building/4-chains.md) por cima. **Nova spec** abre uma missão nova: cada Spec nasce de uma conversa.

A barra lateral direita tem as páginas do projeto: **Quadro**, **Estatísticas**, **Código** e **Definições do projeto**.

## O que os dois modos partilham

- **Barra lateral esquerda**: o seletor de modo, **Plugins** e os seus projetos com as respetivas missões. Cada barra lateral está visível ou oculta. Use os botões nas extremidades da barra de título; arraste o limite de uma barra lateral para a redimensionar.
- **Barra de título**: **Estatísticas de todos os projetos**, **Companion**, **Docs**, **Definições** e as [Pendências](7-the-inbox.md). Com um tema Graphite, um sol ou uma lua alterna entre claro e escuro.
- **Perfis**, à esquerda da barra de título, escolhe que projetos vê: os que só estão neste computador ou os de um [perfil na nuvem](../cloud/1-profiles.md).
- Os botões **Anterior** e **Avançar** na barra de título levam-no de volta aos sítios por onde passou. Clique com o botão direito num deles para ver uma lista.

Na app nativa, as Definições abrem numa janela própria, e uma [missão](../missions/5-mission-windows.md) também pode abrir.

## Pesquisar e agir com ⌘K

Prima **Cmd+K** (**Ctrl+K** no Windows e no Linux). Com a caixa vazia, **Retomar** lista as suas missões mais recentes; **Cmd/Ctrl+1** a **6** abre uma diretamente. Escreva para pesquisar missões, projetos e Specs, ou comece por um prefixo para pesquisar uma só origem:

| Prefixo | Pesquisa |
| --- | --- |
| `#` | Specs do projeto aberto; `#12` encontra a Spec 12 |
| `@` | Missões, pelo título e pelo conteúdo da conversa |
| `/` | Definições do Desktop e do projeto, abertas no bloco certo |
| `f:` | Ficheiros do projeto aberto |
| `?` | Páginas e títulos deste guia |
| `>` | Ações |

A correspondência ignora maiúsculas e acentos. As ações só aparecem onde funcionam e cada uma mostra o seu atalho de teclado.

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
| **Option+Cmd+1** a **9** | Mudar de projeto |
| **Cmd+[**, **Cmd+]** (também **Alt+←**, **Alt+→**) | Anterior, seguinte |
| **Cmd+Z** | Desfazer a última alteração |

Numa missão:

| Teclas | O que faz |
| --- | --- |
| **↑** | Editar uma mensagem em fila, a partir de um compositor vazio |
| **/**, **@** | Comandos, menções |
| **Esc** | Interromper o turno do agente |
| **Option+Cmd+[**, **Option+Cmd+]** | Mudar entre painéis divididos |
| **Cmd+Shift+Enter** | Maximizar ou restaurar um painel |

No Quadro:

| Teclas | O que faz |
| --- | --- |
| **J**, **K** | Spec seguinte, anterior |
| **X** | Selecionar a Spec em foco |
| **M** | Mover a Spec em foco |
| **Cmd+A** | Selecionar todas as Specs da coluna |
