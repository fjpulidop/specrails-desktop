# Rails e jobs

Já tem specs no quadro. É aqui que elas se transformam em código. Um **rail** é a pista que conduz uma spec por todo o pipeline — Architect → Developer → Reviewer → Ship — executando agentes de IA reais para o seu projeto. Esta página explica como lançar um rail, a execução em paralelo e como acompanhar o trabalho a acontecer ao vivo.

## O que é um rail

Imagine o seu ecrã dividido em dois:

```
SpecsBoard (esquerda)       Rails (direita)
─────────────────           ─────────────────
#1 Login flow      ─┐
#2 Webhook retry    │  arraste para
#3 Cost limits      │ ────────────►   Rail 1   ▶ Play
#4 Audit log        │
                    └────────────►   Rail 2   ▶ Play
```

Um rail é uma **pista de execução**. Arrasta um cartão de spec do SpecsBoard para um rail e depois carrega em **▶ Play**. Em repositórios git, o rail dispara o pipeline num git worktree isolado, para que a IA possa editar ficheiros e correr testes sem tocar na sua árvore de trabalho ativa. Se o projeto ainda não for um repositório git, o Specrails passa de forma explícita a executar na pasta partilhada e avisa que não haverá branch nem cartão de PR.

Pode ter vários rails para organizar o trabalho em pistas com nome (uma para a feature em que está concentrado, outra na fila atrás dela). Os rails são **dinâmicos**: o botão **+ Adicionar** no cabeçalho de Rails cria uma nova pista (até 12 por projeto) e as pistas vazias e inativas podem ser removidas. Cada rail é mantido pelo servidor, por isso o seu conjunto de pistas sobrevive a recarregamentos e fica visível para o companion móvel e para o agente integrado — o agente pode até criar um rail sozinho quando todas as pistas estão ocupadas.

## Lançar um rail sobre uma spec

1. **Arraste um cartão de spec** do SpecsBoard para um rail. O ID da spec aparece na lista de specs do rail. (Prefere não arrastar? Use o popover **Mover para o rail** no cartão da spec — mostra um indicador de estado por rail, para não largar trabalho numa pista ocupada.)
2. **Escolha um Loop** no cabeçalho do rail. Um rail executa um **Loop** — é o trabalho que realiza. A predefinição é o Loop `Implement` incorporado; também pode escolher um loop personalizado — um que construiu ou adicionou a partir da galeria de loops (por exemplo `Freestyle` ou `SDD Quick (OpenSpec)`). Veja [O Loop Builder](the-loop-builder).
3. **Carregue em ▶ Play.**

É só isto. O rail arranca um processo de CLI de IA no contexto de execução certo e inicia o pipeline.

### O que há no cabeçalho de um rail

| Controlo | O que faz |
|---------|--------------|
| **Pílula de estado** | `idle`, `running` ou `failed`. Não há um "completed" separado — um rail volta a `idle` quando o seu job termina sem erros. |
| **Lista de specs** | Os IDs atribuídos a este rail. Arraste mais para dentro, ou arraste para fora para desanexar. |
| **Seletor de Loop** | O Loop que este rail executa — o `Implement` incorporado ou um loop personalizado. Veja a tabela abaixo. Guardado por rail. |
| **▶ Play / ■ Stop** | Iniciar ou cancelar. |

### O que um rail executa: Loops {#rail-loops}

Um rail executa um **Loop** — a receita do trabalho. Um loop é **incorporado** e cobre o caso comum; todos os outros são loops personalizados que adiciona a partir da galeria ou constrói:

| Loop incorporado | Comando | O que faz |
|------|---------|--------------|
| **Implement** | `/specrails:implement` | Um job que cobre todas as specs do rail. Executa o pipeline completo Architect → Developer → Reviewer → Ship. A predefinição do dia a dia. |

**Freestyle** e **SDD Quick (OpenSpec)** deixaram de ser incorporados. São modelos comuns da galeria de loops: adicione um em **Loops → Modelos**, publique a sua cópia e escolha-a num rail como qualquer loop personalizado. A app nunca os oferece por iniciativa própria, e um rail que estivesse configurado com algum deles volta a `Implement`. O Freestyle precisa de um fornecedor com suporte para Freestyle (Claude, Codex, Gemini, Kimi ou um motor local).

Para executar várias specs, coloque as relacionadas (até 3) num único rail — o `Implement` executa-as como um só job agregado — ou distribua specs independentes por vários rails: cada rail com git corre em paralelo no seu próprio worktree isolado.

Os incorporados também são editáveis: edite um no Loop Builder e publique-o, e todos os rails que o escolhem passam a executar a sua versão (use **Restaurar original** para voltar atrás).

Além dos incorporados, pode **construir os seus próprios loops** — repetir um ciclo verify → fix → verify até atingir um objetivo, encadear comandos de shell entre AI Steps e muito mais. Esses loops personalizados aparecem no mesmo seletor de Loop. É essa a próxima grande ideia: [O Loop Builder](the-loop-builder).

## A fila de jobs

Sempre que carrega em Play, a execução do rail torna-se um **job**. A regra mais importante a reter:

> **Os rails correm em paralelo.** Cada lançamento suportado por git isola o seu trabalho num worktree do git por spec, por isso vários rails podem correr ao mesmo tempo dentro do mesmo projeto sem se atropelarem. O trabalho novo termina num cartão de decisão **Em revisão**, onde pode criar uma draft PR ou descartar; o trabalho de seguimento para uma spec que já tem uma PR aberta continua o branch dessa PR em vez de recomeçar a partir do branch de integração.

Quer pôr tudo a andar de uma vez? O botão **Lançar todos** no cabeçalho de Rails inicia todas as pistas prontas de uma só vez, após uma única confirmação que enquadra o custo total (N rails × gasto de IA). Os rails vazios, já em execução ou a aguardar uma decisão de PR são ignorados e indicados num toast de resumo compacto. O agente integrado tem o mesmo poder através de `specrails_rails(launch_all)` — e cria um rail novo quando não existe nenhuma pista livre.

Enquanto a caixa **Launch all** está aberta, o Specrails já prepara até três worktrees em segundo plano, para que os rails comecem mais cedo quando confirmar; um lançamento sem nada preparado preenche o seu worktree enquanto faz o fetch. O seu hook Git `post-checkout` continua a correr uma vez para cada worktree novo. Fechar a caixa sem lançar descarta o que foi preparado.

Os projetos sem git não têm isolamento por worktree nem continuação de PR. Podem ser executados na mesma, mas o rail escreve diretamente na pasta partilhada do projeto e o resultado é aceite ou revertido manualmente a partir do quadro de specs.

Não há nenhum botão global de concorrência para ajustar. O único limite automático baseia-se no orçamento: se tiver definido um orçamento diário (do projeto ou da app), a fila entra em pausa automaticamente assim que o gasto do dia atinge o teto.

## Acompanhar a execução

Encontra todos os jobs em **Jobs**, na barra lateral direita do projeto — uma lista de cartões, os mais recentes primeiro. Cada cartão mostra um selo de estado, o selo de perfil, um selo de prioridade, a duração, o custo e o comando lançado. Acima da lista:

- **Chips de filtro de estado** — mostram apenas os jobs num dado estado.
- **Filtro por intervalo de datas** — restringe a uma janela de tempo.
- **Comparar** — escolha dois jobs e veja-os lado a lado.

Clique em qualquer cartão para abrir a **vista de detalhe do Job**, onde estão o log em streaming ao vivo e as métricas ao vivo — e onde, nos jobs Claude, um compositor de chat permite **fazer perguntas ao agente em execução ou orientá-lo a meio da execução** sem parar nada. É essa a próxima página: [A vista de detalhe do job](the-job-detail-view).

## Cancelar um job

Clique em **■ Stop** no cabeçalho do rail. A app envia `SIGTERM` ao subprocesso, espera **5 segundos** por uma saída limpa e depois faz `SIGKILL`. Nenhum processo fica lançado a meio.

## Parar tudo

Se algo parecer errado:

- **Um rail** — clique em **■ Stop** no cabeçalho desse rail.
- **Pausa automática por orçamento** — defina um orçamento diário e a fila entra em pausa sozinha quando o gasto do dia atinge o teto.
- **Tudo** — feche a app de desktop, ou execute `specrails-desktop stop`.

## Integrar localmente com alterações sem commit

**Integrar localmente** junta uma entrega aprovada no seu branch de integração (por exemplo `main`) neste computador, sem PR. Não precisa de um checkout limpo:

- As alterações sem commit que não tocam nos ficheiros entregues ficam onde estão.
- Se as suas alterações tocam nos mesmos ficheiros, o Specrails guarda-as num git stash chamado `specrails: before integrating #N (…)`, integra e volta a colocá-las. O aviso diz *Guardei as suas alterações locais, integrei #N e restaurei-as.*
- Se ao voltar a colocá-las houver conflitos com o código integrado, o Specrails deixa o branch exatamente como integrado e **mantém o stash**: nada se perde. O cartão mostra *As suas alterações locais estão guardadas num stash* com os ficheiros em conflito, **Restaurar as minhas alterações** (nova tentativa, por exemplo depois de alterar o código) e o nome do stash para copiar. Depois, o Specrails restaura-as ele próprio num novo branch `specrails/restore-local-<id>`, num worktree separado: se aí se aplicarem sem conflitos, faz commit; caso contrário, um resolvedor de conflitos com IA trabalha apenas dentro desse worktree, mantendo a sua intenção e o código integrado, e o Specrails faz commit do resultado. O cartão lista os ficheiros restaurados; **Trazê-las de volta para <branch>** coloca-as no seu branch (só então o stash é descartado) e **Descartar o branch restaurado** remove o branch e mantém o stash. Uma missão é apenas informada; nunca tem de executar nada. As skills e comandos OpenSpec gerados pelo Specrails (por exemplo `.claude/skills/openspec-*/SKILL.md`) não contam como alterações suas: num conflito mantêm a versão integrada.
- Os ficheiros ignorados nunca vão para o stash: se algum colidir com a entrega, o Specrails pede-lhe que o mova primeiro.
- Se a app parar entre guardar e restaurar, restaura as suas alterações da próxima vez que o projeto abrir (só se o mesmo branch estiver em checkout).

## Trabalhar com um ramo de integração {#integration-branch}

Cada repositório pode ter um ramo de integração, por exemplo `staging` (**Definições do projeto → Geral → Repositórios e pastas**). Os novos rails e missões partem dele, e **Integrar localmente** faz a fusão nele.

- **O trabalho novo parte da versão mais recente.** O Specrails faz primeiro `fetch` da `origin`. Se o seu ramo local tiver commits integrados que a `origin` ainda não tem, o trabalho novo parte do ramo local, por isso inclui o que integrou e ainda não enviou. Se cada lado tiver commits que o outro não tem, parte do ramo local e regista um aviso: faça `pull` para incluir os restantes.
- **Fazer push depois de integrar localmente** (nas definições do repositório) faz com que **Integrar localmente** também envie o ramo de integração para a `origin`, para que outras pessoas e outros computadores partam dele. O push nunca é forçado: se a `origin` tiver avançado, a integração fica neste computador, e a notificação e o cartão indicam que o push falhou, com o comando para o concluir. Está desativado por predefinição. A partir de um agente: `specrails_projects` `repository_update` com `options.pushAfterLocalMerge`.
- **Atualizar depois de uma release.** Com essa opção ativada, **Integrar localmente** primeiro avança o seu ramo de integração local quando a `origin` avançou e o seu ramo apenas está atrás (por exemplo, depois de uma release trazer a `main` de volta para `staging`), para que a integração parta daí e o push entre. Nunca faz merge nem força: um ramo com commits próprios por enviar, ou alterações sem commit que o avanço substituiria, ficam como estão e o push avisa.

## Previsão de tempo e custo {#launch-forecast}

Antes de clicar em Iniciar, um rail pode mostrar quanto tempo as execuções como esta costumam demorar e, quando faz sentido, quanto costumam custar, por exemplo *Normalmente 6–9 min · $2–4 em execuções como esta*.

O intervalo é a metade central do seu próprio histórico: do percentil 25 ao 75 das execuções concluídas neste projeto com o mesmo loop ou comando e o mesmo motor. São precisas pelo menos 5 execuções comparáveis. Até lá, a linha diz *Ainda sem histórico suficiente* em vez de um palpite. Só entram os custos comunicados pelo fornecedor; os custos estimados ficam de fora. É uma estimativa, nunca uma cobrança.

O valor em dólares só aparece quando se sabe que o motor cobra por uso (por exemplo, uma chave de API). Num plano de subscrição, ou enquanto o modo de cobrança ainda não é conhecido, só aparece o tempo. Quando o rail tem várias specs, o intervalo vale para uma spec e diz isso com *(por spec)*. Se o gasto de hoje mais o topo do intervalo puder atingir o seu orçamento diário, a linha acrescenta *Pode pausar no orçamento* com uma ligação para as definições de orçamento. Se o orçamento de hoje já tiver acabado, Iniciar pede confirmação antes, porque a execução ficaria em pausa até o orçamento ser reposto.


## Limites de utilização {#usage-limits}

Os planos de subscrição limitam quanto pode usar numa janela de 5 horas e numa semanal. A app lê esse limite do fornecedor enquanto as suas execuções trabalham, por isso sabe a hora exata em que uma janela é reposta em vez de a adivinhar a partir do texto do fornecedor.

- **Barra de estado.** O medidor de utilização mostra o fornecedor mais perto do seu limite; fica âmbar a 80 % e vermelho a 90 % de uma janela, com o nome do fornecedor. Definições ▸ Uso de assinaturas mostra os mesmos valores. Quando o fornecedor recusa pedidos mostra *limite · repõe 15:00*, e uma notificação avisa uma vez (categoria **Limites de gasto** em Definições ▸ Notificações).
- **Verificações de lançamento.** **Lançar todos** verifica, num ou dois segundos: o espaço livre onde vivem os worktrees (recusa abaixo de 1 GB e avisa abaixo de 5 GB), se cada motor e o GitHub têm sessão iniciada e quanta quota resta. Lançar N rails numa janela a 80 % ou mais, ou numa recusada, mostra um aviso com a hora de reposição. Uma verificação falhada bloqueia o lançamento até a corrigir.
- **Em pausa no limite.** Quando uma execução atinge o limite fica em pausa em vez de falhar. Retoma sozinha na reposição e repete o passo que o fornecedor recusou. Pode desligar isso numa execução com **Não retomar sozinha**, retomá-la já com **Retomar agora** ou, num loop cujos passos a app executa, **Continuar agora com** outro fornecedor; o novo fornecedor recebe o que foi feito como contexto, nunca como instruções. A pausa sobrevive a um reinício. Uma execução nunca arranca enquanto o computador dorme: espera até estar acordado há dois minutos.
- **Missões.** Um turno de missão que atinge o limite deixa um cartão com a hora de reposição. Nunca continua sozinho: escolha **Continuar às 15:00** ou **Continuar agora com** outro fornecedor.

Após três recusas seguidas a execução para com a mensagem do próprio fornecedor, como antes.

## Para onde ir agora

- [O Loop Builder](the-loop-builder) — o que um rail executa, e como construir os seus próprios loops.
- [A vista de detalhe do job](the-job-detail-view) — fases, métricas ao vivo, cartões de ticket.
