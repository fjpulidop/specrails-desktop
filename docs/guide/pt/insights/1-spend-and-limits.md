# Ver o que gasta

As Estatísticas mostram para onde vai o seu gasto em IA e permitem definir-lhe limites.

## Ler a página Estatísticas

A página **Estatísticas** de um projeto contabiliza todas as chamadas de IA desse projeto: a construção de Specs (o agente, o Auto Check e o revisor), as missões fixadas ao projeto e as explicações de código. As missões sem projeto fixado só são contabilizadas na vista de todos os projetos.

De cima para baixo encontra:

- **Gastos**: o total do período, comparado com o anterior.
- **Para onde foi o dinheiro** e **Cronologia diária**.
- **Por fornecedor** e **Modelos**.
- **Limites de gasto**.
- **Top Specs**: as mais caras.
- **Todas as invocações**: todas as chamadas de IA, uma por linha.

Filtre por período, categoria e motor no topo. O menu de exportação descarrega um resumo ou todas as linhas, em CSV ou JSON, com os mesmos filtros. O que uma Spec já gastou também aparece no seu painel, face ao seu próprio limite. Para todos os projetos em conjunto, escolha **Estatísticas de todos os projetos** na barra de título.

Com projetos num perfil na nuvem, também pode ver [o que gastaram todos os seus computadores](../cloud/2-several-computers.md#spending).

Um montante indisponível não é uma chamada gratuita. O custo estimado (de motores que não o comunicam) está assinalado como tal e, quando todos os motores estão num plano de subscrição, o total é uma estimativa do que custaria por utilização, não dinheiro cobrado. As subscrições dos fornecedores e os custos de ferramentas externas são independentes dos registos do próprio Specrails.

## Definir limites de gasto {#daily-budget}

Abra as **Estatísticas** de um projeto e vá a **Limites de gasto**. Defina limites **diários, semanais e mensais** para este projeto e para toda a app. Seguem a sua hora local. Deixe uma caixa vazia para não ter limite. Aplica-se o menor entre o limite do projeto e o da app. **Definições ▸ Avançado** também mostra o limite diário de toda a app.

Os limites aplicam-se a [cada computador em separado](../cloud/2-several-computers.md#spending), também num projeto de um perfil na nuvem.

Enquanto um limite está esgotado:

- As Specs construídas sozinhas esperam, e continuam sozinhas quando o limite reinicia ou o aumenta.
- Lançar uma Spec sozinha é recusado.
- A construção em direto continua: está lá para a acompanhar.

As suas Pendências mostram o limite atingido com **Aumentar limite**.

Cada Spec tem também o seu próprio limite de tempo e de gasto, definido quando a lança. Veja [regras e limites](../building/2-rules-and-limits.md).

A **Projeção para o fim do mês** e **E se: calcular com outro modelo** são estimativas. Num plano de subscrição, o painel mostra turnos e limites do plano em vez de dólares.

## Verificar os limites do seu fornecedor

Os limites do seu fornecedor são independentes, e conta tudo o que usa nessa conta, também fora do Specrails. A barra de estado e **Definições ▸ Utilização de subscrições** mostram cada janela de utilização e quando reinicia. Uma Spec construída sozinha que atinja um deles fica em pausa e retoma quando reinicia. Veja [fornecedores de IA](../integrations/1-ai-providers.md).
