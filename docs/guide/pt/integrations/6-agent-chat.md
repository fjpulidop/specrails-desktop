# Comande o Specrails a conversar (Agent Chat)

O **Agent Chat** é um copiloto que vive *dentro* do Specrails e pode conduzir a aplicação inteira por si. Em vez de andar a clicar em projetos, specs, trilhos e análises, basta pedir: *«quantos jobs correram bem esta semana?»*, *«cria uma spec para o login social no projeto da API»*, *«lança as três specs de maior prioridade e avisa-me quando terminarem»*. Faz o trabalho chamando as próprias ferramentas do Specrails — as mesmas que o [servidor MCP](mcp-server) expõe — enquanto vê o painel a atualizar-se ao vivo por trás dele.

> **Não confunda com os agentes do pipeline.** A secção *Agentes* (Architect → Developer → Reviewer) trata de *como um trilho implementa uma spec*. O **Agent Chat** é um único assistente que *opera a própria aplicação*. Coisas diferentes, mesma palavra.

## Como abrir

Há uma **bolha** flutuante na parte inferior da janela — clique nela para abrir o painel, ou prima **⌘⇧A** (**Ctrl+Shift+A** no Windows/Linux) a partir de qualquer lado. O painel é uma janela a sério que pode mover, redimensionar, maximizar e devolver à bolha; lembra-se de onde o deixou.

É **não modal de propósito**: o painel por trás continua vivo, por isso quando o agente lança um trilho ou cria uma spec vê-o aparecer em tempo real — não está a olhar para um ecrã congelado.

## Reutilizar o texto selecionado

Selecione texto numa conversa de missão para abrir o respetivo menu de contexto.

**Perguntar sobre isto** abre uma conversa à parte sobre a seleção, como uma pergunta rápida "a propósito". Escreva uma pergunta, ou prima Enter com a caixa vazia para que o texto seja explicado no contexto desta missão. A resposta usa a conversa anterior da missão, e pode fazer outras perguntas a seguir. Nada é guardado: a missão, o respetivo compositor e a sessão do agente não são tocados, e fechar a janela descarta a conversa à parte. O rodapé indica o modelo que respondeu.

**Adicionar à missão**
envia-o para essa mesma missão, usando a fila normal se ela estiver ocupada, e mantém
o seu rascunho inacabado no compositor.

**Começar uma missão separada** oferece **Do zero** (apenas a seleção) e
**Com contexto · Fork** (o histórico e os anexos até à última mensagem
abrangida pela seleção, inclusive). Ambos adicionam um painel dividido, mantêm os painéis
existentes e colocam o texto selecionado no novo compositor para edição. Prima Enter
quando estiver pronto; abrir a missão não envia nada. O fork usa a sua própria
sessão do agente e cópias dos ficheiros, e mostra o título da missão original.
Os cartões herdados são registos só de leitura; as respetivas ações não são repetidas.

Também pode clicar com o botão direito na seleção ou premir **Shift+F10**. Use as setas para
percorrer o menu e **Escape** para o fechar. Selecione mensagens já confirmadas;
o texto ainda em streaming ou à espera na fila ainda não está disponível.

## Várias missões lado a lado {#split-view}

Clique com o botão direito numa missão da barra lateral (ou prima **Shift+F10**) e escolha **Vista dividida**, **Abrir à direita** ou **Abrir abaixo**. A vista dividida coloca-a ao lado da missão em que está quando há espaço para as duas; caso contrário, abaixo. Para abrir uma missão **nova** ao lado da atual, use a seta de **New mission** (ou clique com o botão direito, ou mantenha premido): **Abrir à direita**, **Abrir abaixo** ou, na app de desktop, **Abrir numa nova janela**. Também pode arrastar o botão **New mission** para uma missão: a metade onde vai abrir acende-se e abre aí ao largar (Esc cancela). As missões da barra lateral arrastam-se da mesma forma: largue uma ao lado de uma missão para a abrir aí, ou noutro painel para a mover (a missão do painel principal fica onde está). Para mudar o nome de uma missão, escolha **Renomear** no mesmo menu ou faça duplo clique no nome dela na barra lateral: o nome passa a ser um campo com todo o texto selecionado; **Enter** guarda, **Esc** mantém o nome anterior e um nome vazio volta ao título automático.

- **Redimensionar:** arraste a linha entre duas missões. Ela encaixa no meio; um duplo clique divide o espaço por igual. Com a linha em foco, as setas movem-na (Shift para passos maiores) e Home centra-a.
- **Menu de layout** (o botão de colunas no cabeçalho de cada missão): abrir outra missão à direita ou abaixo, mover a missão para a esquerda, direita, cima ou baixo, trocá-la com outra, maximizá-la, igualar todas as missões ou fechá-la. As opções que deixariam uma missão pequena demais (menos de cerca de 360 × 240 px) ficam desativadas.
- **Atalhos:** **⌥⌘]** / **⌥⌘[** missão seguinte ou anterior, **⌘⇧↵** maximizar ou restaurar, **⌥⌘=** igualar, **⌥⌘W** fechar a missão atual (no Windows/Linux, Ctrl+Alt em vez de ⌥⌘ e Ctrl+Shift+Enter).
- **Janelas pequenas:** quando as missões já não cabem, ficam empilhadas: uma fila de separadores no topo escolhe a que se vê e as outras continuam a correr. O separador aberto mostra os controlos dessa missão (dividir, fechar e o menu ⋮) junto ao nome, e um duplo clique num separador muda o nome da missão; quando a janela volta a alargar, regressam ao cabeçalho de cada missão.

O layout e os seus tamanhos são lembrados nesta janela entre reinícios; missões arquivadas ou eliminadas são descartadas. Fechar o painel de uma missão nunca a para nem a elimina.

Quando o agente escreve enquanto está fora (a app em segundo plano ou outra missão aberta), uma linha **Novo** marca onde começou; fica enquanto lê e desaparece quando escreve nessa missão.

## Quão cheio está o contexto {#context-ring}

Um pequeno anel ao lado da caixa de mensagem mostra quanto da janela de contexto da missão a sessão do fornecedor já usou, conforme o fornecedor indica. Clique nele para ver os tokens usados, o tamanho da janela e o modelo. Quando o fornecedor não indica a janela, ou acabou de compactar o contexto, o anel fica vazio e diz o que é desconhecido. Os fornecedores compactam o contexto por iniciativa própria quando este enche.

**Recomeçar com um resumo.** A partir do popover do anel (o botão principal quando o contexto chega a 75 %), o Specrails escreve um resumo da missão: objetivo, decisões, estado atual e próximos passos. A sua próxima mensagem inicia então uma nova sessão do fornecedor que conhece apenas esse resumo. A conversa permanece no histórico, e uma linha recolhida **Sessão renovada · resumo** mostra o que a nova sessão sabe. Pede confirmação antes, e não está disponível enquanto um turno está em execução nem enquanto a missão está em Intent, que usa a sua própria sessão.

## Pré-requisito: o servidor MCP

O Agent Chat opera a aplicação através do **servidor MCP do Specrails** integrado, por isso este precisa de estar ativo. Se não estiver, o painel abre com um banner **Ativar Specrails MCP** de um clique — prima-o e está pronto (sem reiniciar). Consulte [Controle o Specrails a partir de qualquer IA](mcp-server) para os detalhes; nada é instalado, tudo é local na sua máquina.

## Escolher sobre o que ele trabalha

O cabeçalho tem um **seletor de projeto**. Escolha um projeto e tudo o que pedir fica restrito a ele — *«lança os de alta prioridade»* resolve-se nesse projeto. Deixe-o em **Início** e o agente trabalha sobre toda a sua configuração: pode listar ou criar projetos e responder a perguntas que abrangem tudo. Se pedir algo específico de um projeto estando em Início, ele pergunta qual (ou oferece-se para criar um) em vez de adivinhar.

Escolher um projeto aqui **não** move o seu painel — o alvo do agente e o que está a ver são independentes.

## Níveis de permissão — as rédeas estão consigo

O agente pode mexer na aplicação inteira, por isso decide quanta liberdade ele tem através de um **nível** que muda ao vivo premindo **Shift+Tab** (o mesmo ciclo que o Claude Code usa). Cada nível inclui tudo o que está abaixo:

| Nível | O que ele pode fazer |
|---|---|
| 👀 **Observa** | Só leitura — listar e inspecionar projetos, specs, jobs, análises. Nada muda. |
| ✍️ **Edita** | O acima **+** criar e editar (specs, definições, configuração de trilhos) — alterações reversíveis. |
| ⚡ **Opera** | O acima **+** lançar trabalho de IA que **custa dinheiro** (trilhos, geração de specs). |
| 🔥 **Autónomo** | O acima **+** eliminar e parar coisas — ações irreversíveis. |

Comece em **Observa** e suba o nível apenas quando quiser que o agente aja. Se ele tentar algo acima do nível atual, para e diz exatamente que nível ativar — nunca contorna o limite. Isto é separado dos níveis de Definições ▸ MCP, que regem os assistentes *externos*; o nível aqui é só para este agente interno da aplicação.

Subir o nível **para Autónomo** nunca acontece com um só toque: Shift+Tab a partir de Opera mostra um aviso com **Mudar para Autónomo**, e um novo Shift+Tab volta para Observa. Baixar o nível é sempre imediato.

## Algumas coisas que pode pedir

Quando estiver em **Opera**, experimente:

> *«Lista todas as specs pendentes do projeto da API, depois lança as três de maior prioridade em trilhos separados e vai-as vigiando.»*
>
> *«Quanto gastei esta semana, discriminado por projeto?»*
>
> *«Cria uma spec para um botão de alternância de modo escuro no projeto web, com Contract Layer.»*
>
> *«Algo falhou no último lote — encontra os jobs que falharam e resume porquê.»*

As respostas chegam de forma fluida e já formatadas (títulos, tabelas, listas), cada uma com um pequeno botão de **copiar**. Uma etiqueta de estado em baixo mostra o que o agente está a fazer agora — *A pensar…*, *MCP · jobs*, *Terminal* — para que saiba sempre em que estado está.

Os blocos de código mostram a linguagem e têm o seu próprio botão de **copiar**. Se deslocar para cima enquanto o agente ainda escreve, a pílula **Novas mensagens** aparece acima da caixa — clique nela para voltar à resposta mais recente.

## Detalhes práticos

- **Clique no que ele menciona.** Numa missão fixada a um projeto, os números de spec (`#12`) e os ids de job/execução nas respostas do agente são chips clicáveis: uma spec abre o modal de detalhe do quadro e um id de job abre a vista do job ao vivo. Se a referência já não existir, verá um aviso discreto de "não encontrado".
- **Uma faixa para as suas execuções.** Quando o agente lança trabalho, uma única faixa logo acima da caixa de mensagem acompanha-o: o que a execução está a fazer, em palavras simples ("A escrever a spec a partir das suas alterações"), quantas execuções terminaram, o tempo e o custo real até agora (`—` até o fornecedor faturar). Quando uma execução precisa de si (criar a PR, tentar de novo, voltar ao Intent), a faixa avisa com um ícone e palavras e oferece essa única ação; clique na faixa para abrir o cartão completo da execução logo acima (Esc fecha-o). Com várias execuções, a faixa mostra primeiro a que precisa de si e um pequeno seletor ("Rail 1 · Rail 2 · +1"). A conversa guarda só o que aconteceu ("Iniciado em Rail 1", "Rail 1 falhou: …", "Entregue: PR #812"), e cada linha abre a respetiva execução. As missões que aguardam uma decisão sua mostram um ponto na lista de missões. As ações que iniciam uma nova execução paga (**Relançar**, **Recuperar e tentar novamente**) ou que outras pessoas veem (Criar PR, Publicar) nunca disparam a partir da faixa: esta abre o cartão com o foco nesse botão, para que confirme aí.
- **A faixa pelo teclado.** **⌥R** (**Alt+R** no Windows/Linux) salta da caixa de mensagem para a faixa da missão em que está; prima de novo para mostrar ou ocultar os detalhes da execução, e **Esc** leva-o de volta para onde estava. Fora de um campo de texto, **⌥[** e **⌥]** alternam entre execuções. Com a faixa em foco, **P** pausa ou retoma um Intent e **H** passa-o a um rail; estas letras não fazem nada noutro lado. Prima **?** para ver a lista completa.
- **Siga o plano de trabalho.** Enquanto o agente trabalha, o botão **Plano** abre o seu **Plano de trabalho**: o que se propôs fazer e onde está agora. Segue em direto a própria lista de tarefas do agente, passo a passo (a lista de tarefas do Claude, o plano do Codex).
- **Histórico de prompts.** Com a caixa vazia, prima **↑**/**↓** para percorrer o que perguntou antes (mostrado esbatido enquanto percorre); comece a escrever para editar, ou prima Enter para enviar.
- **Edite a fila.** Enviou mais enquanto o agente estava ocupado? Enquanto houver mensagens na fila, **↑**/**↓** percorre *essas* mensagens: a caixa mostra a selecionada, edita-a aí mesmo e **Enter guarda-a de volta na fila** (Esc cancela; o seu rascunho não enviado volta intacto).
- **Responda com uma tecla.** Quando o agente oferece opções, cada chip tem um número: prima **⌥1**…**⌥9** (**Alt+1**…**Alt+9** no Windows/Linux) com a caixa vazia para escolher uma.
- **Desfaça a eliminação de uma mensagem na fila.** Ao eliminar uma mensagem da fila, **Desfazer** aparece durante alguns segundos e devolve-a à fila.
- **Minimize sem perder nada.** Clique no ✕ para devolver o painel à bolha — a conversa continua a decorrer. Reabra e chega à mensagem mais recente; nada é reescrito.
- **Nova conversa.** O botão **+** inicia um fio limpo; o histórico vive ao nível da aplicação, acima de qualquer projeto individual.
- **Troque de missão e arquive.** O seletor ao lado do projeto ordena as conversas da mais recente, indica agentes a trabalhar e mensagens na fila e oferece pesquisa a partir de oito missões. **Arquivar** guarda uma missão e o seu histórico sem prazo; o trabalho em curso tem de terminar primeiro. As arquivadas abrem em modo de leitura. **Restaurar** permite voltar a enviar. Só uma missão arquivada oferece **Eliminar**, com confirmação, para **Eliminados recentemente** durante 30 dias. **Desfazer** (ou **⌘Z**) devolve-a às arquivadas.

Na barra lateral Missão expandida, o ícone de filtro ao lado de **Projetos** abre três opções: **Todas** (todas as missões não arquivadas, por omissão), **Ativas** (só as que estão a trabalhar agora) e **Arquivadas**. A escolha aplica-se às Favoritas, Sem atribuição e a todos os projetos ao mesmo tempo, e é lembrada depois de recarregar. Enquanto **Ativas** ou **Arquivadas** estiver escolhida, o ícone fica destacado com um ponto, para saber sempre que a lista está filtrada.

As missões favoritas pertencem à missão, não a uma janela: todas as janelas do Specrails, a app Companion e o MCP veem e alteram as mesmas favoritas.

- **Encontre uma missão a partir de qualquer lado.** Prima **⌘K** (ou o botão **Pesquisar** da barra lateral no modo Agente) e escreva qualquer fragmento de que se lembre — uma palavra do título *ou* do que foi dito lá dentro. As missões coincidem de imediato pelo título a partir da memória e, um instante depois, chegam as coincidências por conteúdo com o excerto destacado, mais o projeto fixado e quando teve atividade pela última vez. No modo Agente as missões são o primeiro grupo; no quadro ficam logo a seguir a Projetos. Enter abre a missão.

## Cartões de lançamento e cartões de execução

- **O agente propõe, o utilizador carrega em Play.** Peça para colocar specs num rail ("prepara #12 e #14 num rail") e, em vez de descrever, ele entrega um **cartão de lançamento**: o rail (ou um novo), as specs, engine, modelo, esforço, perfil, loop, PR de destino e branch base opcionais — tudo pré-preenchido com a recomendação dele e tudo editável. Mude o que quiser e carregue em **Play**. Diga "lança agora" e ele lança diretamente.
- **Um único cartão acompanha a execução.** Depois do Play a proposta congela como "Lançado → Rail N" e um **cartão de execução** assume: estado, tempo decorrido, o que o pipeline está a fazer, botão de registo e Parar. Quando o trabalho está pronto para rever, o mesmo cartão passa a ser o cartão de PR de sempre (criar PR, integrar localmente, descartar).
- **As falhas explicam-se.** Se uma execução falha ou fica bloqueada, o cartão mostra o motivo em texto claro e oferece as opções reais — Retomar, Recuperar, Aprovar, Relançar, Descartar — e o agente publica um breve relato a explicar o que aconteceu e o que recomenda. Nunca retoma nem relança por si só; é o utilizador que decide pelo cartão.
- **Sem git, sem fase de PR.** Um projeto sem repositório git (ou sem commits) também recebe um cartão de execução — progresso, registo, falha e recuperação — mas não há branch nem etapa de PR; o cartão avisa.
- **`@rail-N`.** Escreva `@` e escolha um rail para o referenciar na mensagem, com as suas specs e se está livre, ocupado ou a aguardar decisão.

## Subagentes

Alguns fornecedores podem distribuir partes de uma tarefa por **subagentes**: ajudantes que trabalham em paralelo e continuam depois de o agente responder. Os subagentes vêm **ativados por predefinição**; desative-os por projeto se quiser conter o custo, porque multiplicam o custo de um pedido.

- **Desative por projeto.** Abra **Definições → Subagentes** do projeto e desative **Permitir subagentes neste projeto**. Aplica-se a missões, exploração e refinamentos do projeto; os pipelines de Implement nunca são afetados. As missões sem projeto seguem **Definições → Fornecedores de IA → Permitir subagentes em missões sem projeto**.
- **Escolha quem os executa.** Em **Executar subagentes com**, a opção predefinida **Igual ao agente da missão** deixa a própria CLI da missão iniciá-los nativamente: é o mais rápido, e partilham a cache de prompt. Escolha um fornecedor, modelo e esforço para combinar fornecedores — por exemplo, uma missão em Codex com subagentes em Claude. As missões que já usam esse fornecedor continuam nativas com esse modelo; com outro fornecedor, o Specrails inicia cada subagente por si, que começa a frio e pode custar mais, mas dá mais controlo e mostra o custo real de cada um. O Specrails pede confirmação antes da troca, e esses subagentes exibem um selo do fornecedor na missão.
- **Acompanhe o trabalho.** Os agentes iniciados por uma resposta aparecem como uma linha compacta abaixo dela. Fica aberta enquanto trabalham e, quando todos terminam, recolhe-se num resumo com o tempo e os tokens totais. Expanda uma linha para ler o resultado e o custo, ou acompanhar a atividade ao vivo. Cada lançamento fica no seu ponto da conversa, por isso os seguintes nunca se misturam com os anteriores. Pare um agente em execução pela respetiva linha, ou todos pela linha de resumo.
- **O agente continua sozinho.** Quando os agentes em segundo plano terminam, o agente continua e publica o que encontraram, assinalado como *Continuou após os agentes em segundo plano*.
- **Mudar a configuração é seguro.** Uma missão com agentes em execução aplica a alteração quando eles terminam; avisa e oferece **Parar agentes e aplicar agora**.
- **Nada reinicia às escondidas.** Os agentes interrompidos por um reinício ficam assinalados como interrompidos; **Relançar** apenas redige uma mensagem a pedir ao agente que refaça esse trabalho.

## Conectores nas missões {#connectors}

As missões podem usar os conectores e servidores MCP que já configurou em cada fornecedor: os seus **conectores de conta do claude.ai** (Google Drive, Gmail…) e os servidores de `~/.claude.json` quando a missão usa o Claude, os servidores de `~/.codex/config.toml` no Codex e os do Gemini no Gemini. Abra **Definições → Fornecedores de IA → Conectores nas missões** para os ver, agrupados por fornecedor.

- **Tudo começa ativado.** Um conector adicionado mais tarde também. Desative os de que as suas missões não precisam: cada um pode somar milhares de tokens a cada pedido.
- **Tamanhos.** **Medir tamanhos** inicia uma vez cada servidor MCP local e mostra quantas ferramentas tem e quantos tokens ocupam as definições, aproximadamente. O Claude envia essas definições completas em cada pedido; o Codex só as carrega quando o agente procura uma ferramenta, por isso no Codex um conector quase não custa nada até ser usado.
- **O MCP do Specrails nunca é carregado duas vezes.** Se a configuração de um fornecedor também lista o servidor do Specrails, este aparece como sempre excluído: a missão já tem o seu.
- **Algumas linhas não podem ser alteradas.** Um servidor desativado na configuração do próprio fornecedor continua desativado; um adicionado por **Servidores MCP externos** segue essa configuração; o Kimi carrega os seus servidores por si próprio.
- **Os seus próprios servidores MCP do Claude aguardam a pesquisa de ferramentas.** As missões do Claude ainda não carregam os servidores de `~/.claude.json`: sem carregamento de ferramentas a pedido, um servidor grande (alguns têm centenas de ferramentas) encheria o contexto. Serão carregados quando o Claude puder pesquisar ferramentas a pedido.
- **Uma alteração aplica-se a partir do próximo turno.** Esse turno reconstrói uma vez a cache de prompts do fornecedor, por isso custa um pouco mais. **Atualizar** volta a ler as configurações dos fornecedores.

## Algumas coisas a saber

- **Opera e Autónomo custam dinheiro** porque executam IA. O agente destaca as ações que geram custo antes de as fazer; mantenha o nível em Observa ou Edita se só quiser ver e organizar.
- **O agente é de toda a aplicação**, não está preso ao projeto que tem aberto — é por isso que tem o seu próprio seletor e o seu histórico não é por projeto.
- **É tão capaz quanto o MCP permitir.** Se uma área inteira parecer bloqueada, verifique se o servidor MCP está ativado.
