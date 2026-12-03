# Trabalhar num projeto existente {#existing-projects}

Estas funcionalidades ajudam as execuções a respeitar um projeto que já existe: o que uma spec deixa de fora, as perguntas do arquiteto antes de planear, que requisitos um teste realmente comprova, como descrever o código antigo antes de o mudar e as regras que a sua equipa já escreveu. Cada uma precisa de uma versão do specrails-core que a suporte; até lá, o interruptor fica desativado com um aviso para atualizar o Core.

## Fora do âmbito

Cada spec pode listar o que deliberadamente **não** muda. O Quick e o Explore preenchem-no por si; na janela da spec aparece como **Fora do âmbito** por baixo da descrição, um item por linha, e pode ser editado como qualquer outro campo. Os agentes recebem-no com a spec em cada lançamento.

## Perguntas do arquiteto no Jira

Em **Definições ▸ Ancoragem em projetos existentes**, ative **Publicar esclarecimentos do arquiteto no Jira**. Quando uma execução para porque o arquiteto precisa de uma resposta, ou avança com pressupostos, o Specrails publica-os como um comentário na issue do Jira associada. Responda a esse comentário no Jira: a resposta é adicionada à spec como esclarecimento e a execução seguinte da spec lê-a. Continua a poder responder a uma execução em pausa a partir da aplicação.

## Requisitos demonstrados

Quando um teste indica o requisito que comprova (`[spec:<capacidade>/<requisito>]` no título), a página de revisão mostra **Requisitos demonstrados X/Y**: que requisitos um teste aprovado comprova, quais ainda não têm teste e quais a própria alteração tocou. A análise mostra o mesmo por loop. Para que a CI falhe quando um requisito alterado não tem teste, adicione `specrails-core pipeline trace --check --tests-passed` depois dos seus testes.

A biblioteca de loops oferece também a **Varredura de drift**, um loop apenas de leitura que compara o que cada spec diz com o que o código faz e lista cada contradição. Não altera nada.

## Baseline ao tocar

Ative **Baseline ao tocar** para que uma alteração que chega a código que nenhuma spec descreve comece por descrevê-lo: testes de como o código se comporta hoje, comprovados no código inalterado, e uma spec curta do que existe. A página de revisão mostra **Spec criada por onde o trabalho passou** com o módulo, os requisitos e os testes, e o custo aparece à parte. Se esses testes falharem no código inalterado, a execução para antes de editar o módulo e informa disso.

## Regras do projeto {#project-rules}

**Definições ▸ Regras do projeto** lista as verificações que o seu projeto já executa (lint, tipos, testes, CI) e cada regra escrita em ficheiros como `CLAUDE.md` ou `AGENTS.md`, classificadas em:

- **Aplicada**: uma verificação já a garante.
- **Automatizável**: uma verificação poderia garanti-la. **Criar spec** transforma-a numa spec com um clique.
- **Somente humana**: alguém tem de a ver. Estas regras aparecem em cada página de revisão em **Precisa de olhos humanos**.

As regras que o Core ainda não conseguiu classificar (por exemplo, logo após adicionar o projeto, quando o inventário corre offline) aparecem como **Não classificada**; **Refazer inventário** com um fornecedor configurado classifica-as.

**Refazer inventário** atualiza a lista. Quando um projeto ainda não tem comandos de verificação, as definições do agent runtime oferecem primeiro essas verificações.
