# As specs e o backlog partilhado {#specs-backlog}

Uma spec é o acordo para uma alteração: o que deve acontecer, onde acaba e como o vai verificar. As specs do seu projeto formam um só backlog, partilhado pelas missões e pelo Quadro.

## Escrever uma spec útil

Descreva o problema, o comportamento esperado, os critérios de aceitação e os limites. Dê exemplos e diga o que acontece quando algo corre mal. Liste o que a spec deixa **Fora do âmbito**, para o agente não acrescentar ideias vizinhas.

Cada critério deve ser algo que possa ver ou testar.

## Criar uma

Clique em **Nova spec**. A janela abre em **Intent**: descreva o problema e o Specrails escreve o [intent](../missions/6-intent-mode.md) e a spec para os rever. Os outros modos:

- [Quick](2-add-spec-quick-mode.md), para um pedido claro.
- [Explore](3-add-spec-explore-mode.md), para o trabalhar numa conversa.
- Raw, para escrever a spec você mesmo, sem IA.

## Organizar o quadro

Uma spec está em **Rascunho**, **Por fazer**, **Em curso**, **Em revisão**, **Concluído** ou **Cancelado**, e tem uma prioridade de **Crítica** a **Baixa**. Escolha um estado por cima do quadro para ver só essas specs; **Ativas** mostra tudo o que ainda se move e **Todos** mostra todas.

Pesquise com `/`, restrinja a lista com **Filtros** e guarde a disposição com **Vistas**.

Arraste um cartão para o mover para outro estado ou rail. Com o teclado, prima `M` num cartão em foco e escolha para onde vai.

Para trabalhar em várias specs de uma vez, selecione-as com `x`, Ctrl/Cmd+clique ou Shift+clique. Uma barra permite movê-las, etiquetá-las, definir-lhes a prioridade, pô-las num rail, lançá-las ou apagá-las. **Lançar seleção** dá a cada spec um rail livre só seu.

## Triagem: tamanho, risco e loop {#triage}

O Specrails estima cada spec nova ou editada que esteja em **Rascunho** ou **Por fazer**. A etiqueta no cartão mostra o tamanho (XS a XL), o loop recomendado e o grau de certeza. Passe o cursor por cima para ler porquê, se a alteração toca em APIs públicas, dados ou segurança, e que ficheiros deverá alterar. **Recalcular** repete a estimativa; passe o cursor sobre um cartão sem ela e clique em **Triagem**.

Um rail sem loop escolhido começa com o recomendado. Pode sempre escolher outro.

## Iterar com adendos

Quando uma spec já tem trabalho feito e quer mais, use **Adicionar adendo** em vez de reescrever a descrição. É uma nota curta de um só tipo: pedido de alteração, comentário de revisão, esclarecimento ou restrição. Os adendos em aberto seguem com o lançamento seguinte da spec, e o pacote de revisão diz se cada um foi aplicado.

## A cronologia da spec {#spec-timeline}

Abra uma spec e escolha **Cronologia** para ler a sua história inteira: edições, adendos, missões, execuções, pull requests e revisões, cada uma com uma ligação para onde aconteceu. O custo aparece junto ao que o gastou; os valores estimados estão marcados com «est.».

**Exportar passagem** guarda essa história em Markdown ou HTML, ou copia uma descrição de pull request. Tudo o que pareça um segredo é ocultado primeiro.

## Eliminados recentemente {#recently-deleted}

Apagar, mover ou etiquetar uma spec acontece de imediato, sem confirmação. Aparece uma mensagem **Desfazer** durante alguns segundos, e **Cmd/Ctrl+Z** faz o mesmo.

Uma spec ou missão apagada fica em **Definições do projeto ▸ Eliminados recentemente** durante 30 dias. Aí pode restaurá-la ou apagá-la de vez.

## Vários repositórios

Uma spec que altera vários repositórios continua a ser uma só spec, com esses repositórios selecionados. Sem seleção, usa o repositório principal. Veja [um projeto, vários repositórios](../getting-started/6-multiple-repositories.md).
