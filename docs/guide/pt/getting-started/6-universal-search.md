# Pesquisa universal (⌘K)

Prima **⌘K** (**Ctrl+K** no Windows e no Linux) para pesquisar quase tudo no Specrails num só lugar: missões, specs, logs de jobs, ficheiros, definições e este guia. Escreva uma consulta normal para pesquisar missões, projetos, specs e jobs recentes como sempre, ou comece com um **prefixo** para pesquisar numa única fonte.

## Retomar

Com a caixa vazia, o primeiro grupo é **Retomar**: as suas missões e jobs com atividade mais recente, do mais recente ao mais antigo, com o mais recente do projeto aberto à frente para que **Enter** o deixe onde está. Cada linha mostra a luz do seu estado e o nome do projeto quando não é o que está aberto. Quando algo precisa de si, uma linha no topo indica quantas coisas (**3 pendências**) e abre a caixa de entrada, a única lista do que espera por si; os itens da caixa em si não são listados aqui.

Prima de **⌘1** a **⌘6** (de **Ctrl+1** a **Ctrl+6** no Windows e no Linux) para abrir diretamente uma linha de missão ou de job (a linha da caixa não tem número), ou escolha uma linha com as setas e **Enter**. Uma linha abre exatamente como noutros lugares: uma missão abre a missão e um job abre o job. Enquanto a paleta está aberta, essas teclas pertencem-lhe: os atalhos de página (⌘1–5) e a mudança de projeto (⌥⌘1–9) esperam até ela fechar. A ordem fica fixa enquanto a paleta estiver aberta, para que nenhuma linha mude de lugar debaixo dos seus dedos; os estados continuam a ser atualizados, e a lista é reordenada da próxima vez que a abrir. As linhas deste grupo não se repetem em Missões nem em Jobs.

## Prefixos

| Escreva | Pesquisa | Enter abre |
| --- | --- | --- |
| `#` | Specs: título, resumo, descrição, etiquetas, notas fora do âmbito, adendas e comentários. `#12` encontra a spec 12. | A spec |
| `@` | Missões: título e conteúdo da conversa. | A missão |
| `/` | Definições (do Desktop e do projeto) pelo nome ou pela forma como as chamaria. | A janela de definições nesse bloco, visível e com o foco |
| `f:` | Ficheiros do projeto, por nome ou caminho. | O ficheiro no explorador de código |
| `log:` | Logs de jobs: comandos, nomes de loops, títulos de fases e diagnósticos de falha. | O job |
| `?` | Este guia: títulos de páginas e cabeçalhos. | O guia nesse cabeçalho |

Ao escrever um prefixo, este transforma-se numa **etiqueta** na caixa de pesquisa e a caixa guarda só a sua consulta. Prima **Backspace** com a caixa vazia (ou clique no × da etiqueta) para remover o âmbito. Com a caixa vazia, a paleta lista os prefixos por baixo da caixa; clique num para começar. `>` continua a listar ações, como antes.

## Destaques

Os resultados mostram um excerto curto em torno da primeira ocorrência, com o texto correspondente destacado. A pesquisa ignora maiúsculas e acentos, por isso `revisao` encontra «Revisão».

## Definições

`/` conhece os principais blocos de definições, no seu idioma: tema, idioma, editor, orçamentos, notificações, webhooks, atualizações, branch, ambiente, telemetria, regras e mais. As definições do projeto aparecem quando há um projeto aberto. Escolha uma e a janela certa abre nesse bloco. Sem prefixo, uma correspondência forte (três ou mais caracteres) acrescenta até três definições aos resultados normais. `/budget` também encontra o painel de Orçamento (limites, projeção, e se…), onde ficam os limites semanal e mensal. Um comando com barra, como `/implement`, aparece por baixo das definições, num grupo próprio, por isso o prefixo `/` nunca o esconde.

## Logs de jobs

`log:` pesquisa num índice compacto, não na saída em bruto de uma execução: o comando, o nome do loop, os títulos das fases e o diagnóstico curto de uma execução que falhou, ficou bloqueada ou encravou. Nunca guarda fluxos de tokens nem a saída de ferramentas, por isso continua pequeno e rápido. É mantido por projeto e guarda as execuções mais recentes.

## Bom saber

- `#`, `f:` e `log:` pesquisam no projeto ativo; abra primeiro um projeto.
- O âmbito de ficheiros respeita as regras de exclusão do explorador de código.
- Cada grupo mostra só os melhores resultados; refine a consulta para restringir.
