# Criar uma spec com Quick ou Raw

O Quick transforma um pedido claro numa spec que pode rever. O Raw guarda exatamente o que escrever, sem usar IA. Se conhece o problema mas não a solução, use o [Intent](../missions/6-intent-mode.md), o modo em que **Nova spec** abre.

## Quick: deixar a IA escrever

1. Clique em **Nova spec** e escolha **Quick**.
2. Diga quem precisa da alteração, o que deve acontecer e como vai verificá-lo. Anexe maquetes ou documentos, ou use **A partir de um website** para capturar parte de uma página web.
3. Num projeto com vários repositórios, escolha quais altera.
4. Prima **Gerar Spec**. Uma mensagem mostra o tempo; **Ver** abre a spec quando está pronta.

A linha **Contexto:** mostra quanto do seu projeto a IA lê antes de escrever. Abra-a para mover o [seletor de contexto](3-add-spec-explore-mode.md#context-scope): mais contexto demora mais e custa mais, mas a spec ajusta-se melhor ao seu código.

Lá dentro, o **Ajuste fino** tem **Enriquecer com Contract Layer**, que acrescenta os nomes, dados e ficheiros exatos que a alteração deve usar. Veja [a Contract Layer](4-drafts-and-contract-layer.md).

Leia o resultado antes de o lançar. Corrija tudo o que a IA tenha assumido.

## Raw: escrevê-la você mesmo

Escolha **Raw**, escreva ou cole a spec, defina o título, a prioridade e as etiquetas e prima **Criar**. Nenhuma IA corre. Pode acrescentar um intent mais tarde, a partir da spec.

## Guardar não lança nada

A spec vai para o backlog. Para a construir, ponha-a num [rail](../pipeline/1-rails-and-jobs.md). Se ainda houver decisões por tomar, continue no [Explore](3-add-spec-explore-mode.md).
