# Rails agendados

Deixe as suas Specs prontas e elas começam sozinhas à hora que escolher, neste computador, mesmo que não esteja presente. De manhã vê o que foi entregue e o que está à sua espera.

**Rails agendados** está na barra lateral, por cima de **Plugins**. Diz quando começam as próximas Specs e mostra um ponto quando alguma precisa de si.

## Agendá-las {#schedule}

Escolha **Agendar lançamento**, ou selecione várias Specs no Quadro e escolha **Agendar…**. A janela pede-lhe:

- **Que Specs**: as que já podem ser lançadas e ainda não têm hora. **Ver porquê** diz-lhe o que falta às outras. Uma Spec de uma [cadeia](4-chains.md) traz o resto da sua cadeia, por ordem.
- **Quando**: esta noite, amanhã ou outro dia, e a hora.
- **Hora limite**: depois dela não começa mais nenhuma. A que estiver a meio termina. Para uma noite são as 7:00, se não a alterar.
- **Gasto**: o que podem gastar no total, ou **Sem limite**. Se o atingirem, ficam em pausa até o aumentar. Pode passar um pouco, porque só se sabe quanto gasta um agente quando acaba o seu turno. Num plano de subscrição, é o que o trabalho custaria por utilização, não dinheiro [cobrado](../insights/1-spend-and-limits.md). Cada Spec mantém também o seu próprio [limite](2-rules-and-limits.md).
- **Agente** e **Cada uma**, em **Alterar**: o mesmo agente para todas, e o máximo que cada uma pode trabalhar ou gastar. Se não mexer neles, o agente de cada missão constrói-as com as regras de cada Spec.

Antes de aceitar, uma frase diz-lhe quantas começam, quando, quantas ao mesmo tempo, até que horas e por quanto.

Para agendar uma só Spec, escolha **Deixá-lo construir sozinho…** e, em vez de **Agora**, a lista que já tem para esta noite ou **Escolher hora**. Num Intent, está em **Quando e limites…**.

## Antes de começarem

Cada Spec diz **Pronta** ou **Precisa de si**, com o que lhe falta e um botão para o resolver: um agente com a sessão terminada, comandos escritos noutro computador que ainda não aceitou, uma pasta que não está onde estava. Enquanto não o resolver, essa Spec não começa. As outras, sim.

Meia hora antes, só recebe uma notificação se ainda faltar alguma coisa. Se a lista começar depois da meia-noite, chega às 23:00. Se nessa noite já tiver começado outra lista, não chega: a partir daí, nada toca.

Pode continuar a editar uma Spec agendada: é construída como estiver a essa hora.

Quando lança uma Spec à mão, a janela também diz se falta alguma coisa no projeto dela, e pode lançá-la na mesma.

## Enquanto trabalham

- Começam pela ordem da lista, duas ao mesmo tempo. Altere-o em **Definições**, em **Rails em simultâneo**: até quatro. Uma Spec que lance à mão passa à frente.
- Seguem as mesmas [regras](2-rules-and-limits.md) que qualquer Spec [construída sozinha](1-live-or-alone.md). Se o limite de utilização do fornecedor se esgotar ou a ligação cair, esperam e continuam sozinhas.
- Se duas seguidas pararem pelo mesmo motivo, ou logo ao começar, não começa mais nenhuma até que o diga.
- Nada do que trabalha sozinho toca durante a noite, mesmo que o tenha lançado à mão.

Desde que agenda algo até terminar, o Specrails mantém o computador ativo. Para um dia posterior a amanhã, a janela pergunta-lhe se quer mantê-lo ativo até lá. Deixe-o ligado à corrente, com a tampa aberta e sem sair do Specrails. Se fechar a tampa, ele suspende-se.

## De manhã {#morning}

Às 7:00, ou à hora limite se for mais tarde, uma única notificação resume a noite toda: quantas Specs foram entregues, quantas pararam e quantas não começaram. A página mostra primeiro o que está à sua espera e depois o que foi entregue e já pode ser [integrado](3-verification-review-and-delivery.md#merging).

- Uma Spec que parou oferece o mesmo que [qualquer outra](1-live-or-alone.md): retomá-la em direto, relançá-la com mais margem ou descartá-la.
- Uma Spec que estava em pausa à hora limite também fica à sua espera. Com **Continuar agora**, prossegue.
- Uma Spec que não começou fica à sua espera, guardada. Lance-a agora ou deixe-a para esta noite: nunca passa sozinha para a noite seguinte.

## Se mudar de ideias

- Na lista toda: **Lançar agora…**, **Alterar hora e limites…**, **Adicionar Specs…** ou **Remover todas…**.
- Numa Spec: arraste-a para a mudar de lugar, ou escolha **Lançar agora…**, **Mudar para outra hora…** ou **Remover da lista**. Uma Spec removida fica guardada.
- Escreva na missão de uma Spec que está a trabalhar e ela continua consigo. Após meia hora sem mensagens volta a trabalhar sozinha, ou antes, se escolher **Deixá-lo continuar sozinho…**.

## Pedi-lo por palavras {#words}

- **Numa missão**: diga «deixa estas três para esta noite». O agente mostra-lhe a proposta num cartão, e nada começa enquanto não a aceitar.
- **A partir do seu assistente**, por [MCP](../integrations/5-mcp-server.md): pode agendar, alterar, remover e lançar, e contar-lhe como correu a noite. Antes de agendar ou lançar alguma coisa, espera pelo seu sim.

## O que não faz

Não acorda um computador suspenso, não integra, não aceita comandos por si e não se repete todas as noites.
