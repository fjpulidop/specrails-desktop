# Trabalhar num projeto existente {#existing-projects}

Estas funcionalidades ajudam as execuções a respeitar um projeto que já existe: o que uma spec deixa de fora, as perguntas que o arquiteto tem antes de planear, que requisitos um teste realmente prova, como descrever código antigo antes de o alterar e as regras que a sua equipa já escreve. Se o seu Specrails Core ainda não suportar alguma, o respetivo interruptor fica desligado e pede-lhe que [atualize o Core](5-updates.md).

## Fora do âmbito

Cada spec pode listar o que deliberadamente **não** altera. O Quick e o Explore preenchem-no por si; na janela da spec aparece como **Fora do âmbito** por baixo da descrição, um item por linha, e pode editá-lo como qualquer outro campo. Os agentes veem-no com a spec em cada lançamento.

## Perguntas do arquiteto no Jira

Em **Definições do projeto ▸ Regras ▸ Ancoragem em projetos existentes**, ative **Publicar esclarecimentos do arquiteto no Jira**. Quando uma execução pára porque o arquiteto precisa de uma resposta, ou segue em frente com pressupostos, o Specrails publica-os num só comentário na issue do Jira associada. Responda a esse comentário no Jira: a resposta é acrescentada à spec como esclarecimento e a execução seguinte da spec lê-a. Ainda pode responder a uma execução em pausa a partir da app.

## Requisitos demonstrados

Quando um teste nomeia o requisito que prova (`[spec:<capability>/<requirement>]` no seu título), a página de revisão mostra **Requisitos demonstrados X/Y**: que requisitos um teste aprovado prova, quais ainda não têm um e quais a própria alteração tocou. As Análises mostram o mesmo por loop. Para fazer a CI falhar quando um requisito alterado não tem teste, acrescente `specrails-core pipeline trace --check --tests-passed` depois dos seus testes.

A biblioteca de loops também oferece a **Varredura de drift**, um loop só de leitura que compara o que cada spec diz com o que o código faz e lista todas as contradições. Não altera nada.

## Baseline ao tocar

No mesmo sítio, ative **Baseline ao tocar** para que uma alteração que chega a código que nenhuma spec descreve comece por o descrever: testes de como o código se comporta hoje, comprovados sobre o código sem alterações, e uma spec curta do que existe. A página de revisão mostra **Spec criada por onde o trabalho passou**, com o módulo, os requisitos e os testes, e o respetivo custo aparece à parte da alteração. Se esses testes falharem no código sem alterações, a execução pára antes de editar o módulo e avisa.

## Regras do projeto {#project-rules}

**Definições do projeto ▸ Regras ▸ Regras do projeto** lista as verificações que o seu projeto já executa (lint, verificações de tipos, testes, CI) e todas as regras escritas em ficheiros como `CLAUDE.md` ou `AGENTS.md`, ordenadas em:

- **Aplicada**: uma verificação já a garante.
- **Automatizável**: uma verificação podia garanti-la. **Criar spec** transforma-a numa spec com um clique.
- **Apenas humana**: alguém tem de olhar. Aparecem em todas as páginas de revisão em **Precisa de olhos humanos**.

As regras que o Core ainda não conseguiu classificar (por exemplo logo depois de adicionar o projeto, quando o inventário corre offline) aparecem como **Não classificada**; **Refazer inventário** com um fornecedor configurado classifica-as.

**Refazer inventário** atualiza a lista. Quando um projeto ainda não tem comandos de verificação, **Definições do projeto ▸ Comandos de verificação** oferece primeiro estas verificações.
