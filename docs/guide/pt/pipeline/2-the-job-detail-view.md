# Inspecionar uma execução antes de repetir

Abra uma execução a partir de **Jobs**, de um rail ou de uma missão para ver o que está a fazer, o que precisa de si e porque parou.

## O que a página mostra

A linha de cima mostra o estado, o tempo e o passo atual. Por baixo estão os separadores:

- **Motivos da falha**, se a execução falhou. Diz **Continuar** se a parou.
- **Grafo de execução**: o caminho que a execução seguiu. Escolha um passo para ver as suas tentativas; **Só o caminho percorrido** oculta o resto.
- **Detalhe do registo**: cada passo com a sua saída. As vistas **Passos**, **História** e **Registo** mostram mais ou menos. Desloque-se para cima para ler e use **Retomar acompanhamento** para voltar ao passo em direto.

Um job simples tem um só separador **Registo** em vez do grafo. Junto aos separadores, **Detalhes** mostra o custo, os turnos e os tokens. O custo é o valor real do fornecedor, por isso pode aparecer só no fim.

A página de uma execução terminada separa **Implementação**, **Validação**, **Arquivo** e **Entrega**. Uma execução pode terminar sem a spec ser cumprida, por isso olhe para a **Validação** e não apenas para saber se a execução teve êxito.

## Orientar uma execução

- **Pausar** pára depois do passo atual; **Retomar** continua a mesma execução. Algumas execuções não podem pausar.
- **Parar execução** termina-a. O trabalho é mantido e pode continuá-la mais tarde.
- Se a execução aceitar instruções, escreva uma por baixo do registo. O agente lê-a no turno seguinte.

Se a execução lhe perguntar algo, a pergunta aparece por cima dessa caixa e também nas pendências e na missão. Escolha uma opção ou escreva a sua resposta. Pode ser sobre uma [verificação que falha ou uma alteração que ninguém pediu](../missions/3-review-and-delivery.md#run-questions).

Escolha o esforço de raciocínio antes de lançar, no cartão de lançamento da missão ou no rail, quando o loop e o motor o permitem.

## Quando uma execução falha

Os **Motivos da falha** dizem o que aconteceu e onde, por exemplo testes falhados, um limite de utilização, uma ferramenta em falta, uma porta em uso, tarefas por terminar ou um tempo esgotado. Se os registos não o disserem, mostra **Causa desconhecida**. Por baixo estão os caminhos que podem funcionar, cada um com o que faz:

| Ação | O que faz |
| --- | --- |
| **Continuar** | Mantém todo o trabalho e segue a partir do passo que falhou |
| **Continuar para a revisão** | Envia-o para revisão, com o que falta como verificações para você fazer |
| **Editar a spec e relançar** | Abre a spec; lance-a de novo depois de a alterar |
| **Corrigir o ambiente** | Mostra o que o seu computador precisa e o comando a executar |
| **Começar de novo** | Executa de novo desde o início, sem o trabalho desta tentativa. Está no menu **⋯** |

Uma **porta em uso** não é uma falha da alteração: pare o outro processo e execute de novo.

Por baixo do cartão, a **Análise de IA** lê o registo e explica a causa, citando as linhas que usou. Pode sugerir opções em **Escolha como seguir**; clique numa ou escreva a sua com **Outra instrução…**. É a opinião de uma IA, por isso verifique as linhas que cita.

Se uma execução parar da mesma forma várias vezes, a página diz-o. Escolha outro caminho em vez de repetir.

## Tentativas

De cada vez que continua, a execução torna-se uma nova tentativa do mesmo trabalho. A página mostra qual está a ver e deixa-o abrir as outras; só a mais recente conta como pendente.

Quando o Specrails sabe como corrigir uma falha, continua uma vez sozinho e diz-o. Nunca o faz com credenciais, limites de gasto ou de utilização, nem numa execução que parou. Desative-o em **Definições ▸ Fornecedores de IA ▸ Continuar execuções falhadas**.

Para repetir parte de um loop, escolha uma tentativa terminada no grafo e **Repetir a partir daqui**.

## Execuções guardadas

Abra **Execuções guardadas** na página **Jobs** para continuar uma execução depois de a app fechar ou falhar. Se um passo foi interrompido enquanto alterava ficheiros, veja primeiro as alterações e escolha que passos continuar. Os passos concluídos não se repetem.

As execuções são guardadas sem limite de tempo. Para apagar as antigas, abra **Retenção do histórico**, defina os dias, guarde e use **Pré-visualizar limpeza** antes de **Eliminar histórico expirado**. As execuções ativas e as entregas pendentes nunca são apagadas. O registo do job e os custos ficam sempre.

## Comparar e comunicar

Em **Jobs**, **Comparar 2 jobs** mostra duas execuções lado a lado. Para comunicar um problema, veja os [diagnósticos](../settings/3-pipeline-telemetry-and-diagnostics.md).
