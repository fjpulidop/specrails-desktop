# O tour pelo dashboard

Com um projeto adicionado, está a olhar para o seu **dashboard do projeto** — a sua base para transformar specs em código entregue. Eis como se orientar.

## A visão geral

A janela tem três zonas:

- **Barra lateral esquerda** — a sua lista de projetos. Clique em qualquer projeto para mudar para ele instantaneamente; tudo o resto na janela atualiza-se em conformidade. O botão **Adicionar projeto** também vive aqui. Arraste um projeto para cima ou para baixo para reordenar a lista (ou use **Mover para cima** / **Mover para baixo** no menu de contexto).
- **Área principal** — o dashboard do projeto ativo: as suas specs e o pipeline que as executa.
- **Barra lateral direita** — a navegação entre as secções do projeto atual.

## O dashboard principal

É aqui que o trabalho acontece. O dashboard mostra:

- **As suas specs** — as specs que criou, organizadas por estado (de Backlog / Por fazer até Concluído). Pode vê-las como uma lista, uma grelha ou cartões tipo post-it, conforme preferir.
- **Uma forma de adicionar uma spec** — comece um novo trabalho. Pode escrever uma spec rápida diretamente, ou abrir um chat **Explorar** guiado que o ajuda a moldá-la através de conversa e redige a spec por si.
- **Rails** — estas são as pistas onde as specs são construídas. Largue uma spec num rail e lance-o para a enviar pelo pipeline Arquiteto → Developer → Revisor → Ship. Vários rails podem correr ao mesmo tempo, por isso pode trabalhar em várias coisas em paralelo.

Quando uma spec está em execução, vai ver o progresso do seu pipeline e os logs em direto — a saída em tempo real da IA enquanto desenha, programa e revê a sua alteração.

## A barra lateral direita: secções do projeto

A barra lateral direita é o seu painel de comutação para o projeto atual. Passe o rato por cima para a expandir, ou afixe-a aberta. As secções que vai encontrar:

- **Dashboard** — o quadro de specs e os rails (onde estava agora mesmo).
- **Jobs** — todas as execuções do pipeline deste projeto, passadas e presentes, com estado, duração e a possibilidade de aprofundar o detalhe e os logs de qualquer execução.
- **Integrações** — extras opcionais, como ligar as suas specs a um quadro do **Jira** ou ativar ferramentas adicionais para a IA.
- **Definições** — opções por projeto (telemetria, orçamentos, configuração de fornecedores e muito mais).

## A barra de estado

Uma faixa fina percorre o fundo da janela. É igual nos modos Missão e Quadro, e mantém-se discreta: quando não há nada a dizer, um espaço fica simplesmente vazio.

- **Ligação** (à esquerda) — vazia enquanto está tudo bem. Mostra *A religar…* (âmbar) ou *Sem ligação* (vermelho) apenas quando a app perde o seu servidor local, e *A sincronizar…* durante um momento depois de voltar a ligar.
- **Atualizar** (à direita) — aparece quando uma nova versão está pronta e a app está inativa há cerca de meio minuto. Clique para abrir o cartão de atualização (consulte [Atualizações](../settings/6-updates.md)).
- **Uso do plano** (à direita) — um único medidor para o fornecedor mais perto do seu limite. Fica neutro até aos 80 %, passa a âmbar com o nome do fornecedor a partir dos 80 % e a vermelho a partir dos 90 %, e mostra *limite · repõe 15:00* quando o fornecedor recusa pedidos. Passe o rato por cima ou clique para ver as janelas de cada fornecedor e o gasto de hoje neste projeto.
- **Recursos da app** (à direita) — um ícone e o número de processos, só enquanto há trabalho a correr. Clique para ver o CPU e a memória, uma tendência da memória e a divisão por origem: missões e chats, rails, loops e jobs, processos em segundo plano, terminais, CLIs de agentes, MCP e runners, Git e o próprio servidor do Specrails. Expanda uma origem para ver os seus processos. Abaixo das origens, **Portas dos worktrees de execução** lista as portas servidas pelo servidor de desenvolvimento ou de testes de cada rail (rail, spec, projeto e processo) e avisa quando outro processo ocupa as portas atribuídas a um rail. Na app para desktop, **Manter o computador ativo** também está aqui; enquanto estiver ligado, um ícone de chávena na barra de estado indica-o (clique nele para voltar a permitir a suspensão).
- **Botão do terminal** (à direita ao fundo) — abre o painel de terminal integrado. Carregue em **Cmd+J** (macOS) ou **Ctrl+J** (Windows/Linux) para o alternar a qualquer momento. É uma shell completa, aberta diretamente na pasta do seu projeto.

## Janelas próprias

Na app de desktop, alguns ecrãs abrem como janelas reais em vez de painéis dentro da janela principal: **Definições**, o detalhe de um job aberto a partir de uma missão, e **Loops** e **Plugins** no modo Missão. Pode movê-las para outro ecrã e continuar a trabalhar na janela principal. Cada uma usa os controlos de janela do próprio sistema; as Definições e a janela do job também fecham com **Escape**. As alterações que fizer aí, como o tema ou o idioma, aplicam-se de imediato à janela principal. Na versão de browser, estes ecrãs abrem como painéis.

## Notificações do que precisa de si {#attention}

O Specrails avisa-o quando algo precisa de si: uma pergunta ou a resposta de uma missão, uma revisão pronta para decidir, uma execução que falhou, ficou bloqueada ou deixou de avançar, um limite de gasto e um job concluído. A forma depende de onde estiver:

- **Fora da app** — uma notificação do sistema com o projeto e a causa. Na app para desktop não é possível clicar nela; quando voltar, um aviso resume (**3 pendências**) e abre o item, ou **Pendências** quando são vários. Os avisos que chegam enquanto **Continue de onde parou** ou o tour da plataforma estão abertos esperam até os fechar e depois chegam como um só.
- **Noutra parte da app** — um pequeno aviso com **Abrir**.
- **Já o está a ver** — nada. Uma missão que está a acompanhar não avisa das próprias respostas; uma execução encravada é a exceção e avisa sempre.

Cada novo estado de um item é anunciado uma vez; depois de reiniciar, nada antigo volta a ser anunciado. Na caixa de entrada, os itens que ainda não viu têm um ponto; **Marcar como não lido** e **Marcar como lido** alteram isso. Na app para desktop, o ícone da Dock (o lançador no Linux) mostra quantos itens ainda não viu.

Escolha do que quer ser avisado em **Definições ▸ Notificações**: desative tudo, escolha as categorias (perguntas e respostas, revisões, falhas, limites de gasto, jobs concluídos), acrescente um som, oculte o emblema da Dock ou desative um projeto. O sino ao lado do nome de um projeto na caixa de entrada (**Silenciar as notificações de …**) também o silencia, tal como **Silenciar as notificações de …** no menu **Mais ações** de uma linha; os seus itens continuam na caixa de entrada.

Um item é descrito da mesma forma em todo o lado: a linha da caixa de entrada, o seu cartão no quadro ao vivo e a sua notificação usam o mesmo título e as mesmas palavras para dizer porque está à espera (por exemplo **Orçamento diário do projeto atingido** · **Trabalho em pausa** · **5,12 $ de 5,00 $ gastos**).

## O quadro ao vivo {#live-board}

O **quadro ao vivo** mostra num só lugar todas as execuções de todos os seus projetos: rails, loops, sessões de Intent e jobs. Abra-o no ícone **Quadro ao vivo** da barra de título, com **Cmd+Shift+B** (**Ctrl+Shift+B** no Windows e no Linux) ou com **Abrir quadro ao vivo** na paleta de comandos. Também é uma ligação (`?live=1`), por isso **Voltar** fecha-o.

Escolha como o quer ler com o seletor no cabeçalho (a sua escolha fica guardada):

- **Por estado**: três colunas. **Requer atenção** é exatamente o que a caixa de entrada lista (revisões prontas para decidir, perguntas, falhas, execuções bloqueadas, limites de gasto, atualizações do Jira), da mais antiga para a mais recente, e o seu número é o da caixa de entrada; cada cartão mantém a luz do seu estado, por isso uma revisão e uma pergunta distinguem-se facilmente. **Abrir Pendências**, no topo da coluna, abre a lista completa. **Em curso** reúne o que está em execução, depois o que espera na fila e depois o que está em pausa (com a luz de pausa). **Concluído hoje** reúne o que terminou, foi integrado ou parado hoje, e esvazia-se à meia-noite. Uma execução fica sempre numa única coluna.
- **Por missão**: uma linha por missão com todas as execuções que iniciou, o seu projeto, motor, número de execuções e o gasto de hoje. As missões que precisam de si vêm primeiro; as execuções que nenhuma missão iniciou fecham a lista em **Fora de uma missão**.

Cada cartão mostra o estado da execução, o rail ou o tipo (e o projeto quando o quadro abrange vários), o título, o que está a fazer neste momento, as suas etapas quando existem, o motor, há quanto tempo corre ou espera e o custo quando é conhecido. Uma pergunta mostra o seu texto uma única vez. Uma entrega que daria conflito mostra um chip curto (**2 conflitos**); passe o ponteiro por cima ou dê-lhe o foco para ler a frase completa. O botão do cartão é a mesma ação do resto da app: **Responder**, **Abrir revisão**, **Retomar**, **Tentar novamente**, **Aumentar limite** ou **Abrir**, que abre a missão que iniciou a execução ou a própria execução. Filtre por projeto, por tipo (Rails, Loops, Intent, Jobs) ou por motor; o cabeçalho resume quantas precisam de si e quantas estão em curso (as contagens das colunas que vê) e quanto gastou hoje.

Na app para desktop, o quadro abre sempre numa janela própria, para um segundo ecrã: qualquer forma de o abrir traz essa janela para a frente, e **Cmd+Shift+B** mostra-a ou oculta-a. Os seus botões, **Abrir Pendências** incluído, atuam na janela principal, que vem para a frente.

## Alguns atalhos úteis {#shortcuts}

- **Cmd/Ctrl+B** — afixar ou recolher a barra lateral esquerda; **Option+Cmd+B** (**Ctrl+Alt+B**) faz o mesmo com a direita.
- **Cmd/Ctrl+J** — alternar o painel de terminal.
- **Cmd/Ctrl+K** — a paleta de comandos: pesquise missões, projetos e jobs e **execute ações**. Escreva um verbo ("nova", "lançar", "mover", "mudar") ou comece com **>** para listar ações: Nova spec (também em Explorar), Lançar ou Mover uma spec, Abrir a sua revisão, Entregar ou Pausar um Intent, Nova missão, Mudar o tema, Alternar entre os modos Missão e Quadro, Abrir as definições da app ou do projeto numa secção, Executar um loop, alternar as barras laterais, Voltar ou Avançar, Desfazer a última alteração e Eliminados recentemente. As ações que precisam de uma escolha (um rail, um estado, um tema, uma secção) abrem uma segunda página; **Backspace** com a pesquisa vazia volta atrás. Cada ação mostra o seu atalho de teclado, por isso a paleta ensina as teclas. Só oferece o que funciona onde está e segue as mesmas regras dos botões (uma spec que não pode ser lançada não é oferecida). Com a pesquisa vazia, lista as suas **Ações recentes** e **Lugares recentes**.
- **Cmd+[ / Cmd+]** (**Alt+← / Alt+→** no Windows/Linux), os botões **←  →** da barra de título ou os botões retroceder/avançar do rato — recuam ou avançam pelos lugares onde esteve: specs, missões, jobs, projetos e painéis em ecrã inteiro. Clique com o botão direito (ou mantenha premido) um botão para ver os últimos lugares.
- **Cmd+Shift+I** (**Ctrl+Alt+I** no Windows e no Linux) ou o botão **Pendências** na barra de título — a lista **Pendências**: tudo o que espera por si em todos os seus projetos, numa só lista agrupada por projeto. Reúne revisões prontas para decidir, perguntas que um agente está a aguardar, execuções que falharam ou ficaram bloqueadas, execuções em pausa pelo orçamento diário e atualizações do Jira que não puderam sincronizar. Cada linha tem um botão para a ação principal (**Abrir revisão**, **Responder**, **Retomar**, **Tentar novamente**, **Aumentar limite**); o resto fica no seu menu **Mais ações** (**⋯**): **Adiar 1 hora**, **Adiar até amanhã**, **Concluído**, **Marcar como lido** ou **Marcar como não lido**, e **Silenciar as notificações de** o seu projeto. As setas percorrem os botões principais das linhas; **Tab** chega a **⋯**, as setas movem-se dentro do menu e **Esc** fecha só o menu. Um item adiado ou concluído volta sozinho se o seu estado mudar. O botão mostra quantos itens aguardam; é o mesmo número que o quadro ao vivo e a paleta de comandos mostram. Uma notificação de limite do fornecedor abre a lista. A lista também é uma ligação (`?inbox=1`) e uma ação da paleta de comandos. Também lista os marcos que ficaram em pausa ou esperam num ponto de controlo (**Retomar** / **Continuar**) e os cartões de missão que esperam a sua decisão: uma proposta de lançamento, uma oferta de Intent ou uma oferta para corrigir a CI (**Abrir missão**).
- **M** — com um cartão de spec em foco no quadro, abre um seletor para o mover para um estado ou um rail, o equivalente de arrastar e largar com o teclado. Funciona também com uma seleção múltipla, e a paleta oferece-o como **Mover a spec em foco…**.
- **?** — a folha de atalhos. Escreva na caixa de pesquisa para filtrar os atalhos e encontrar páginas e secções deste guia, que abrem no guia sem sair do seu ecrã. Os pequenos ícones **ⓘ** e as ligações **Saiba mais** ao lado das definições, dos rails, do Intent, do seletor de contexto e dos orçamentos abrem o guia na secção correspondente da mesma forma.

## Para onde ir a seguir

E aqui está a vista de conjunto. A partir daqui, o passo natural é **adicionar uma spec** e lançá-la num rail — veja o pipeline correr de ponta a ponta e, depois, consulte **Analytics** para ver quanto custou. Bem-vindo a bordo.
