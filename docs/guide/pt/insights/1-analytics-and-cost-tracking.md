# Ver o que gasta

As Análises mostram para onde vai o seu gasto em IA e permitem definir limites.

## Ler a página Análises

A página **Análises** de um projeto contabiliza todas as chamadas de IA desse projeto: rails, loops e jobs, escrita de specs, resumos de ficheiros, análise de falhas e os turnos de missões e de Intent fixados ao projeto. As missões sem projeto fixado só são contabilizadas na vista de todos os projetos. Cada chamada pertence a uma de cinco categorias que dizem porque se gastou: **Implementação**, **Missões**, **Specs**, **Código** e **Suporte**.

De cima para baixo encontra:

- **Gastos**: o total do período, comparado com o anterior.
- **Para onde foi o dinheiro** e **Cronologia diária**.
- **Por fornecedor** e **Modelos**.
- **Orçamento**.
- **Top specs**: as mais caras.
- **Todas as invocações**: todas as chamadas de IA, uma por linha.
- **Mais desagregações**: tempo até à decisão, economia dos loops e outras comparações.

Filtre por período, categoria e motor no topo. O menu de exportação descarrega um resumo ou todas as linhas, em CSV ou JSON, com os mesmos filtros. O custo de uma spec aparece sob o seu título. Para todos os projetos em conjunto, escolha **Análises de todos os projetos** na barra de título.

## Comparar o que é comparável

Inspecione o fornecedor, o modelo, a duração, os tokens e o custo da execução, quando disponíveis. Um montante indisponível não significa uma execução gratuita. O custo estimado (de motores que não o comunicam) está assinalado como tal e, quando todos os motores estão num plano de subscrição, o total é uma estimativa equivalente à API, não dinheiro cobrado. As subscrições dos fornecedores, os limites da conta e os custos de ferramentas externas são independentes do histórico local do Specrails.

Compare execuções com âmbito e critérios de aceitação semelhantes. Inclua as repetições e o trabalho de revisão: uma primeira tentativa barata pode dar um resultado final mais caro. As execuções falhadas e abortadas ficam fora das médias de custo, mas contam no total de execuções e na taxa de falhas.

## Definir limites de gasto {#daily-budget}

Abra as **Análises** de um projeto e vá a **Orçamento**. Pode definir:

- **Limites diários, semanais e mensais**, para este projeto ou para toda a app. Seguem a sua hora local.
- **Um limite por execução.** Uma execução pára e pergunta-lhe quando o seu próprio custo atinge o valor.

Deixe uma caixa vazia para não ter limite. Aplica-se o menor entre o limite do projeto e o da app.

Quando um limite é atingido, a fila fica em pausa, os rails não são lançados e um loop em curso pára entre passos. As suas pendências oferecem então **Aumentar limite**. Um loop que só espera pelo limite diário continua sozinho no dia seguinte.

O limite por execução é verificado antes de cada passo de IA, por isso um passo muito caro ainda o pode ultrapassar. A **Projeção para o fim do mês** e **E se: calcular com outro modelo** são estimativas. Num plano de subscrição, o painel mostra turnos e limites do plano em vez de dólares.

## Verificar os limites do fornecedor

Os limites do seu fornecedor são independentes e conta tudo o que usa nessa conta, também fora do Specrails. A barra de estado e **Definições ▸ Utilização de subscrições** mostram cada janela de utilização e quando reinicia. Veja os [fornecedores de IA](../integrations/1-ai-providers.md).
