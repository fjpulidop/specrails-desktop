# Pesquisa, pendências e quadro ao vivo

Três sítios ajudam-no a acompanhar vários projetos de uma vez: a paleta de comandos encontra coisas e executa ações, a lista **Pendências** mostra o que espera por si e o quadro ao vivo mostra todas as execuções numa só vista.

## Pesquisar e agir com ⌘K

Prima **Cmd+K** (**Ctrl+K** no Windows e no Linux). Com a caixa vazia, **Retomar** lista as suas missões e jobs mais recentes; **Cmd/Ctrl+1** a **6** abre um diretamente. Escreva para pesquisar missões, projetos, specs e jobs recentes, ou comece por um prefixo para pesquisar uma só origem:

| Prefixo | Pesquisa |
| --- | --- |
| `#` | Specs do projeto aberto; `#12` encontra a spec 12 |
| `@` | Missões, pelo título e pelo conteúdo da conversa |
| `/` | Definições do Desktop e do projeto, abertas no bloco certo |
| `f:` | Ficheiros do projeto aberto |
| `log:` | Um índice compacto dos logs dos jobs: comandos, nomes de loops, fases e diagnósticos de falhas |
| `?` | Páginas e títulos deste guia |
| `>` | Ações: nova spec, lançar ou mover uma spec, abrir a sua revisão, passar um Intent a um rail ou pausá-lo, mudar de tema ou de modo, executar um loop, desfazer e mais |

A correspondência ignora maiúsculas e acentos. As ações só aparecem onde funcionam e cada uma mostra o seu atalho de teclado.

## Responder às pendências {#inbox}

O botão **Pendências** na barra de título (**Cmd+Shift+I**, **Ctrl+Alt+I** no Windows e no Linux) abre a lista **Pendências**: revisões prontas para decidir, perguntas à espera de resposta de um agente, execuções falhadas ou bloqueadas, execuções em pausa num limite de gasto, atualizações do Jira que não sincronizaram, marcos em pausa e cartões de missão à espera da sua decisão, agrupados por projeto.

Cada linha tem um botão principal, como **Abrir revisão**, **Responder**, **Retomar**, **Tentar novamente** ou **Aumentar limite**. **Mais ações** oferece **Adiar 1 hora**, **Adiar até amanhã**, **Concluir**, **Marcar como lido** ou **Marcar como não lido**, e silenciar o projeto. Um item adiado ou concluído volta sozinho se o seu estado mudar.

## Acompanhar todas as execuções no quadro ao vivo {#live-board}

Abra o **Quadro ao vivo** na barra de título ou com **Cmd+Shift+B** (**Ctrl+Shift+B**). **Por estado** mostra **Pendências** (os mesmos itens e a mesma contagem da lista de pendências), **Em curso** e **Concluído hoje**; **Por missão** agrupa as execuções sob a missão que as lançou. Cada cartão mostra o estado da execução, o passo, o motor, o tempo decorrido, o custo quando é conhecido e a mesma ação principal das pendências. O custo de uma execução é marcado com **~** quando é uma estimativa. Filtre por projeto, tipo ou motor. Na app nativa, o quadro abre numa janela própria, por isso pode deixá-lo num segundo ecrã.

## Escolher as notificações {#attention}

O Specrails avisa-o quando algo precisa de si. A forma depende de onde está:

- **Fora da app**: uma notificação do sistema.
- **Na app, noutro sítio**: um aviso pequeno.
- **Já a ver o assunto**: nada. Uma execução parada é a exceção: avisa sempre.

Em **Definições ▸ Notificações**, **Avisar-me** liga ou desliga tudo. Em **Avisar-me sobre**, escolha o que quer ouvir:

| Categoria | É avisado quando |
| --- | --- |
| **Perguntas e respostas** | Um agente espera a sua resposta ou uma missão respondeu |
| **Revisões prontas** | Uma entrega ou um pull request espera a sua decisão |
| **Falhas** | Uma execução falhou, ficou bloqueada ou deixou de avançar |
| **Limites de gasto** | Uma execução parou num limite de gasto ou no limite de utilização do fornecedor |
| **Jobs concluídos** | Um job terminou enquanto estava fora da app |

Também pode acrescentar um som, ocultar o **Selo do Dock** (quantos itens das pendências ainda não viu) ou desligar um projeto. Os itens de um projeto silenciado continuam a aparecer nas pendências.
