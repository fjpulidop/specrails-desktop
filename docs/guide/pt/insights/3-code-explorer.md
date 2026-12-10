# Explorar o seu código {#code-explorer}

**Código** permite ler os ficheiros do projeto e ver o que o Specrails alterou neles, e porquê. É só de leitura: para editar um ficheiro, use o seu editor ou peça ao agente. **Copiar caminho do ficheiro** copia a localização do ficheiro. O painel **Ficheiros** numa missão funciona da mesma forma.

## Orientar-se

O lado esquerdo tem três vistas:

- **Ficheiros**: a árvore de ficheiros. **Alterados por IA** mostra só os ficheiros que o Specrails alterou; **Todos os ficheiros** mostra tudo.
- **Pesquisar**: encontra ficheiros pelo nome (**Nomes de ficheiros**) ou pelo texto que contêm (**Conteúdo**), num repositório ou em todos.
- **Atividade**: as alterações feitas por cada execução, agrupadas por repositório e execução. Inclui trabalho que ainda não foi integrado.

Num projeto com vários repositórios, confirme em qual está: o mesmo caminho pode existir em dois.

## Perceber um ficheiro

Por cima do código aparece um resumo em linguagem simples. **Gerar resumo** escreve-o e **Regenerar resumo** atualiza-o. A marca **Desatualizado** indica que o ficheiro mudou depois de o resumo ser escrito.

Por baixo do código, a **História de construção** lista todas as specs que construíram o ficheiro. **Explicar esta alteração** escreve uma explicação curta de uma delas.

Os resumos e as explicações usam IA. **Definições ▸ Código** define o idioma deles e um **Orçamento mensal (USD)**.

## Seguir uma spec

Também funciona ao contrário: abra uma spec para ver os ficheiros em que tocou. Cada alteração registada mostra o que essa execução fez, por isso pode diferir do ficheiro tal como está hoje. Veja [os detalhes da execução](../pipeline/2-the-job-detail-view.md) para o resto.
