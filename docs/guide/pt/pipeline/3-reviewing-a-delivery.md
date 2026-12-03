<!-- guide-revision: mission-first-v1 -->

# Rever uma entrega na app {#review-a-delivery}

Uma entrega pronta para revisão tem duas vistas: **Resumo** (o veredicto, as evidências e os botões de decisão) e **Alterações** (o que a entrega realmente mudou). Abra a revisão a partir do botão **Rever** da entrega e escolha **Alterações**.

## Ler as alterações

A lista de ficheiros à esquerda mostra cada ficheiro alterado com o seu estado (adicionado, modificado, eliminado, renomeado), as suas contagens de linhas `+` e `−` e uma marca quando o dá como visto. O diff à direita carrega um ficheiro de cada vez, por isso uma alteração grande continua fluida. Alterne entre os esquemas **Unificado** e **Dividido**; o Specrails lembra-se da sua escolha. Um ficheiro muito grande mostra as primeiras linhas com **Carregar o diff completo do ficheiro**; um ficheiro binário é listado como binário.

As alterações são medidas a partir do ponto em que a entrega se separou do branch base, por isso o que chegou à base depois não aparece. Se a entrega ainda não tiver um branch combinado, pode escolher de que spec ler o branch. Uma entrega de um Intent que trabalhou em vários repositórios mostra as alterações de todos eles, medidas a partir do commit em que o Intent começou.

## Notas do revisor sobre o código

As conclusões do revisor, os riscos assinalados e os comentários de revisão que a execução devia resolver aparecem por baixo da linha a que se referem. As notas que não indicam ficheiro nem linha ficam listadas acima da lista de ficheiros, por isso nada fica escondido. As entregas antigas, e os revisores que não indicaram um local, mostram as suas conclusões nessa lista.

## Pedir ao agente para mudar algo

Selecione linhas clicando nos números (Shift-clique alarga o intervalo), escolha **Pedir uma mudança ao agente** e descreva a alteração. O Specrails guarda-a como feedback de revisão na spec, com o ficheiro, o intervalo de linhas e o código selecionado, e mostra uma mensagem com uma ligação para a spec. A próxima execução dessa spec recebê-lo-á. Para a iniciar já, use **Pedir alterações** no Resumo. Aqui não há conversas de comentários entre pessoas; fale com a sua equipa no GitHub.

## Abrir no seu editor

**Abrir no editor** abre o ficheiro, na linha selecionada, no VS Code, no Cursor ou num IDE da JetBrains. Escolha o editor em **Definições → Código → Editor**. O ficheiro abre a partir da sua própria cópia do projeto, onde o branch da revisão pode não estar ativo.

## Ver os conflitos antes do merge {#merge-preview}

Cada entrega que está à sua espera é comparada com o seu branch base **tal como está agora** (o último `origin/<base>` obtido), sem tocar no seu checkout: o Git combina os dois em memória e nada é escrito no seu repositório. O cartão do rail, o pacote de revisão e o live board mostram então:

- **Entra em conflito com main em …**: a alteração já não entra sem conflitos; os ficheiros são listados. Aparece com o aspeto de aviso.
- **Colide com o Rail N em …**: outra entrega à espera sobre a mesma base altera as mesmas linhas, por isso a que for integrada em segundo lugar terá conflitos.
- **main avançou N commits desde que este branch foi criado**: a base avançou; considere atualizar o branch antes de decidir.
- **Já está em main**: a alteração já entrou (por exemplo depois de um squash merge).

No quadro ao vivo o resultado é um chip curto (**2 conflitos**, **Sobrepõe 1 run**, **Base avançou**) cuja frase completa aparece ao passar o ponteiro ou ao dar foco. A pré-visualização atualiza-se quando uma entrega muda de estado ou um run termina. Quando o Specrails integra vários resultados por iniciativa própria, integra primeiro os que entram sem conflitos. É preciso o Git 2.38 ou posterior; com um Git mais antigo a pré-visualização indica que não está disponível.

## Vale a pena ver antes de aceitar {#watch-outs}

O bloco **Vale a pena ver antes de aceitar** do pacote de revisão lista o que merece a sua atenção. As dependências que não puderam ser instaladas (por exemplo, um registry privado que respondeu 401) aparecem primeiro, porque as verificações que precisam delas não correram. Quando a verificação foi deixada à CI, o pacote avisa *Não verificado localmente: uma verificação não pôde correr aqui e a verificação foi deixada à CI. Reveja a CI do pull request antes de fazer merge.* Numa entrega que abrange vários repositórios, a contagem de ficheiros de teste cobre todos os repositórios.

## Escolher o que acontece a uma entrega {#pr-decision}

Uma execução concluída pede uma só coisa: o que fazer com o resultado. O cartão mostra um botão principal para o próximo passo (criar o PR, publicá-lo ou verificá-lo) e, ao lado, **Rever**, que abre o pacote de revisão em linguagem simples. Tudo o resto está em **Mais ações**:

- **Mudar para o branch** coloca o branch na pasta do seu projeto para o poder testar.
- **Integrar localmente** junta o resultado no seu branch base neste computador. Não precisa do GitHub e confirma antes.
- **Descartar** remove o resultado e o seu branch. Confirma antes.

Se uma ação falhar, o aviso diz o que correu mal e oferece **Repetir**.

Quando uma entrega tem um pull request por repositório e alguns dependem de outros, fazer merge ou publicar um repositório antes daqueles de que depende é recusado com **Integre primeiro os pull requests de que depende**. Mesmo assim pode forçar depois de confirmar, com **Avançar mesmo assim**.

## Deixar o Specrails manter o PR verde {#pr-ci}

Depois de criar um PR a partir de uma missão, a conversa oferece **Acompanhar e corrigir a CI do PR #N**. É opcional e nunca começa sozinho. Escolha **Iniciar** e o Specrails espera pelos checks do PR, corrige os que falham, resolve os conflitos com o branch base fazendo merge dele, verifica o resultado no seu computador e envia a correção para o mesmo PR, até os checks ficarem verdes. Pode acompanhar na faixa de execuções ("À espera da CI", "A corrigir os checks que falham", "A enviar a correção para o PR").

Nunca faz push forçado, nunca reescreve o branch, nunca enfraquece um check e nunca publica, faz merge ou fecha o PR: essas decisões continuam a ser suas. Se não conseguir terminar (os checks continuam a falhar, um check obrigatório nunca comunica resultado, precisa de um segredo que só o utilizador pode fornecer), para e explica porquê. **Agora não** oculta a oferta para esta entrega. Pode iniciá-lo mais tarde com **Corrigir CI / Conflitos** em **Mais ações** no cartão do PR ou no rail.

## Teclado

| Tecla | Ação |
| --- | --- |
| `j` / `k` | Ficheiro alterado seguinte / anterior |
| `n` / `p` | Nota do revisor seguinte / anterior |
| `v` | Marcar o ficheiro como visto |

As teclas são ignoradas enquanto escreve num campo. Marcar como visto é privado: se o ficheiro mudar numa revisão posterior, mostra **Alterado desde que o viu** e volta a contar como não visto.
