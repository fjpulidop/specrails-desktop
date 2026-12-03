# Specs e o backlog {#specs-backlog}

Uma **spec** é a unidade de trabalho que o pipeline de IA implementa. Pense nela como um ticket: um título, uma descrição do que quer fazer, uma prioridade e, opcionalmente, etiquetas. Quando lança o pipeline, os agentes de IA leem a spec e agem sobre ela — por isso, uma spec clara é o input mais importante para um bom resultado.

Por vezes, na app, as specs também são chamadas de **tickets** — as duas palavras significam o mesmo.

## O quadro

Cada projeto abre no seu **Dashboard**, que mostra a **SpecsBoard** — a lista de todas as specs do projeto. Este é o seu backlog. É aqui que cria novas specs, define a sua prioridade, as arrasta para um rail para as implementar e vê o seu estado mudar à medida que o trabalho avança.

O quadro tem dois modos de visualização, alternados a partir de um botão na barra de ferramentas e memorizados por projeto:

- **Vista de post-its** (a predefinida) — mosaicos em forma de cartão com resumos curtos.
- **Vista de lista** — linhas compactas de uma só linha.

A barra de ferramentas das Specs tem duas linhas. A primeira reúne um campo de **pesquisa** (prima `/` para lá chegar; procura no título, `#número`, etiqueta ou chave do Jira), um único botão **Filtros**, os controlos de ordenação e vista, e **Nova spec**. A segunda linha é o **seletor de estados**: cada estado como um segmento próprio com contagem em direto, mais dois grupos inteligentes, **Ativas** (a predefinição: tudo o que ainda está em movimento, ou seja rascunhos, por fazer, em curso e em revisão) e **Todos** (tudo, com Concluído fixado no fundo). Quando a coluna é estreita, os estados menos usados recolhem-se num menu **Mais**, e o estado escolhido fica sempre visível. A sua escolha é lembrada por projeto e espelhada no URL, pelo que um refresh ou uma ligação partilhada restaura a vista exata. **Filtros** abre um único painel com uma secção por dimensão: **etiquetas** (seleção múltipla) e, em projetos ligados ao Jira, **épico**, **sprint** e **estado Jira** (os estados *reais* do fluxo do quadro, p. ex. "Code Review", agrupados sob o estado a que mapeiam e combinados com o seletor de estados). Enquanto uma pesquisa ou um filtro restringe o quadro, uma terceira linha mostra cada um como um chip removível, indica "x de y" specs e oferece **Limpar tudo** (que mantém o estado escolhido). Ordene por **Predefinida**, **Ticket #** ou **Prioridade**, cada uma com um seletor ascendente/descendente.

### Selecionar várias specs

Faça a triagem em lote em vez de uma spec de cada vez. Prima `x` num cartão em foco, clique num cartão com `Ctrl`/`⌘` ou clique com `Shift` para selecionar um intervalo (um intervalo fica dentro de uma coluna: as specs ativas ou o grupo Concluído). `Ctrl`/`⌘`+`A` seleciona toda a coluna em que está e `Esc` limpa a seleção. Cada cartão mostra uma caixa de seleção ao passar o rato por cima ou ao receber o foco, e os cartões selecionados têm o contorno destacado. Nenhuma destas teclas atua enquanto escreve no campo de pesquisa.

Assim que uma spec é selecionada, aparece uma barra flutuante na parte inferior do quadro com a contagem e as ações:

- **Mover para** muda o estado. As specs locais recebem os estados locais; as que vêm do Jira recebem os estados reais do fluxo do quadro do Jira e passam pela mesma fila do Jira que um movimento individual.
- **Etiqueta** acrescenta uma etiqueta à seleção, ou remove uma que as specs já tenham.
- **Prioridade** define a mesma prioridade para todas.
- **Adicionar a um rail** coloca a seleção num rail.
- **Lançar tudo** dá a cada spec selecionada o seu próprio rail livre e inicia-as em paralelo, depois da mesma confirmação e verificação do orçamento diário do *Lançar tudo* dos rails. As specs que ainda não podem ser lançadas (por exemplo, em revisão sem PR aberta) ou que não encontram um rail livre são ignoradas e contabilizadas no resumo.
- **Eliminar** envia as specs para *Eliminadas recentemente*.
- **Limpar** (ou `Esc`) descarta a seleção.

Eliminar e alterar o estado, as etiquetas ou a prioridade podem ser desfeitos num único passo: um só aviso *Desfazer* (ou `⌘Z`) restaura todas as specs alteradas. Se algumas falharem, um único aviso indica quantas correram bem e quantas não. A seleção só contém specs que está a ver: um filtro que oculta uma spec selecionada retira-a da seleção.

### Vistas guardadas

O botão **Vistas**, ao lado de **Filtros**, guarda o quadro tal como está agora: o seletor de estado, os filtros, a ordenação e a densidade (não o texto da pesquisa). Escolha **Guardar a visão atual…**, dê-lhe um nome («Prontas para lançar», «Sprint 42», «Falhas desta semana») e escolha-a depois no mesmo menu. **Gerir visões…** muda o nome de uma visão, atualiza-a com o quadro tal como está, copia a ligação ou elimina-a. As visões pertencem ao projeto. Uma ligação copiada (`?view=…`) aplica a visão quando é aberta nesta aplicação, e a paleta de comandos (`⌘K`) pode guardar a visão atual ou mudar para outra.

## Estados

Uma spec percorre um pequeno conjunto de estados. O quadro dá a cada um uma pista visual consistente para que possa ler o estado do seu backlog de relance:

| Estado | O que significa |
|--------|---------------|
| **Rascunho** | Uma ideia em curso guardada a partir de uma conversa do modo Explore. Ainda não está pronta para implementar — pode voltar e continuar a dar-lhe forma. Mostra uma etiqueta `Draft`. |
| **Por fazer** | Pronta para ser executada. É aqui que uma spec terminada aterra quando a cria. |
| **Em curso** | O pipeline está a trabalhar nela neste momento (um ponto azul pulsante). |
| **Em revisão** | Implementada — cada execução terminada estaciona aqui as suas specs para a sua aprovação: faça merge da PR em rascunho ou mova-as manualmente (uma etiqueta âmbar). |
| **Concluído** | Aprovada — a PR foi integrada, ou moveu-a manualmente para aqui (um visto verde). |
| **Cancelado** | Abandonada (um X vermelho). |

Os rascunhos vivem no mesmo grupo ativo que as specs Por fazer — não há uma coluna separada para eles — mas têm um contorno subtilmente colorido e uma etiqueta `Draft` para serem fáceis de identificar. Veja [Rascunhos e o Contract Layer](drafts-and-contract-layer.md) para a história completa sobre rascunhos.

## Prioridades

Cada spec que não seja um rascunho tem uma prioridade: **Crítica**, **Alta**, **Média** ou **Baixa**. A prioridade é apenas uma ferramenta de organização — ajuda-o a decidir o que implementar a seguir e permite-lhe ordenar o quadro. Define-a ao criar uma spec e pode alterá-la a qualquer momento clicando com o botão direito no cartão da spec e escolhendo **Definir prioridade**.

Os rascunhos são a única exceção: um rascunho pode *não* ter prioridade nenhuma, porque ainda é uma ideia em curso. A prioridade fica fixada quando confirma o rascunho numa spec a sério.

## Criar uma spec

Para criar uma spec, clique em **Nova spec** (o botão Mais na barra de ferramentas da SpecsBoard). Abre-se a janela **Adicionar Spec** com algumas formas de trabalhar:

- **Intent** (a predefinição) — descreve o problema, o resultado que quer e como saberá que funcionou; a IA escreve o intent e depois deriva dele a spec para a rever. Veja [Intent](../integrations/intent-mode#intent-mode).
- **Quick** — descreve o que quer e a IA escreve a spec completa de uma só vez. Veja [Adicionar Spec — modo Quick](add-spec-quick-mode.md).
- **Explore** — conversa com a IA, e ela ajuda-o a dar forma à spec turno a turno. Veja [Adicionar Spec — modo Explore](add-spec-explore-mode.md).
- **Raw** — o que quer que escreva é guardado tal e qual como uma spec, sem qualquer IA envolvida. Use este modo quando já tem o texto da spec pronto.

Qual escolher depende do quão clara já está a ideia. Conhece o problema mas não a solução? Intent. Sabe exatamente o que quer? Quick. Ainda a pensar nela? Explore. Já tem o texto? Raw.

O **Intent** de uma spec fica acima da sua descrição no detalhe da spec: problema, resultado pretendido, como saberemos, quem e o que é afetado, restrições e perguntas em aberto. Pode adicioná-lo ou editá-lo aí; cada agente que trabalha na spec recebe-o primeiro.

## Adendos: iterar sobre uma spec existente

Quando uma spec já tem trabalho por trás — uma PR em revisão, uma funcionalidade integrada — e quer *mais*, não reescreva a descrição: isso desvirtua a spec (e sincroniza o desvio com o Jira) e obriga a próxima execução a replanear tudo. Abra a spec e adicione um **adendo**: uma nota curta com um tipo (pedido de alteração, feedback de revisão, esclarecimento, restrição) e as suas palavras. Os adendos abertos seguem automaticamente com o próximo lançamento dessa spec em qualquer loop — Implement ou um loop personalizado — para que a execução altere apenas o que pediu, e o pacote de revisão reporta cada um como aplicado, parcialmente aplicado ou bloqueado. Se a execução falhar ou descartar a entrega, voltam sozinhos a **Aberto**. O agente de missão pode adicioná-los por si quando lhe pede para alterar algo numa spec existente.

## Rever uma entrega: o que ver primeiro

Quando uma execução termina, o pacote de revisão abre com **O que ver**: o resumo curto do revisor de IA com os pontos mais arriscados primeiro (alto, depois médio, depois baixo, cada um com ficheiro e linha), o comportamento que muda, as regras em que a alteração assenta, os caminhos de código que nenhum teste exercita e as verificações que só uma pessoa pode fazer. Os mesmos riscos, caminhos sem teste e verificações aparecem num bloco curto no topo da pull request, e o cartão da missão mostra o principal risco numa linha. O resumo orienta a revisão, não é um resultado de verificação: nunca bloqueia Aceitar. As execuções feitas com um Specrails Core anterior não têm resumo e o pacote continua igual.

## Desfazer e Eliminados recentemente {#recently-deleted}

Eliminar uma spec, movê-la para outro estado, mudar as suas etiquetas ou retirá-la de um rail acontece de imediato — sem um "Tem a certeza?" antes. Em vez disso, um aviso oferece **Desfazer** durante cerca de oito segundos, e **⌘Z** (**Ctrl+Z** no Windows e no Linux) faz o mesmo enquanto não estiver a escrever num campo. Desfazer é por projeto: mudar de projeto encerra essa janela de tempo.

Uma spec eliminada (e uma missão eliminada) não desaparece. Vai para **Definições → Eliminados recentemente**, nas definições do projeto, onde a pode **Restaurar** durante 30 dias ou **Eliminar definitivamente**, o que pede confirmação antes. Passados 30 dias, é removida de vez. Descartar trabalho não enviado, fechar à força uma pull request e remover um projeto continuam a pedir confirmação antes, porque não podem ser revertidos. Uma spec ligada ao Jira continua a ser movida com **Mover para**, em vez de eliminada.

## A cronologia da spec e a passagem {#spec-timeline}

Abra uma spec e passe para o separador **Cronologia** para ler toda a sua história num só sítio: as edições e adendas, as missões que lhe tocaram, cada execução com as suas fases e ações do agente, os eventos do pull request e o veredito do revisor com os seus achados. As entradas são agrupadas por dia, os chips filtram por tipo e cada entrada liga à missão, execução ou revisão de onde vem. Os grupos longos (fases, ações do agente, turnos de missão) ficam recolhidos com uma contagem e expandem no próprio sítio.

O custo aparece junto da entrada que o gerou, com os dois tipos separados: um valor reportado pelo fornecedor e outro estimado pela tabela de preços local (marcado «est.»). Se um fornecedor é faturado por um plano, a cronologia e as exportações mostram turnos, nunca dólares; uma execução que não reportou custo simplesmente não o mostra.

**Exportar passagem** (o menu junto aos separadores, ou ⌘K → *Exportar passagem de #N*) gera um ficheiro Markdown ou uma página HTML autónoma com o resumo, as decisões (adendas, esclarecimentos, vereditos do revisor), as estatísticas do diff, o custo e o que continua em aberto (adendas abertas e achados de revisão por resolver). **Copiar como descrição de PR** (também no ⌘K) coloca uma versão mais curta em Markdown na área de transferência. Os títulos seguem o idioma da aplicação. Tudo passa pela mesma ocultação de segredos usada pela auditoria de ações do agente, e o aviso diz-lhe quando algo foi ocultado.

## Para onde ir a seguir

- [Adicionar Spec — modo Quick](add-spec-quick-mode.md) — a forma mais rápida de transformar uma ideia numa spec.
- [Adicionar Spec — modo Explore](add-spec-explore-mode.md) — dê forma a uma spec em conversa.
- [Rascunhos e o Contract Layer](drafts-and-contract-layer.md) — guarde trabalho em curso e enriqueça specs para o pipeline.
