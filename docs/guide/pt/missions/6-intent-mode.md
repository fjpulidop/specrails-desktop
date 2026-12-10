# Intent: diga o problema, não a solução {#intent-mode}

O **Intent** é a forma de começar o trabalho no Specrails. Descreve o problema e o resultado que quer; o Specrails deduz a spec a partir daí e você revê-a.

## O intent

Um intent tem seis partes, e nenhuma delas é a solução:

| Parte | O que contém |
| --- | --- |
| **Problema** | O que falha hoje, para quem e quando custa |
| **Resultado pretendido** | O que é verdade depois de resolvido |
| **Como saberemos** | Sinais que pode observar; tornam-se critérios de aceitação |
| **Quem e o que é afetado** | Pessoas, ecrãs ou sistemas |
| **Restrições** | Limites que qualquer solução tem de respeitar |
| **Perguntas em aberto** | O que ninguém sabe ainda |

Se indicar uma solução («adicionar uma cache Redis»), o intent guarda para que serve («a API responde em menos de 200 ms»). A sua solução passa a ser uma restrição, se a exigir, ou uma pergunta em aberto, se for apenas uma opção.

## De onde vem um intent

- **Numa missão.** O agente entrevista-o e mostra um cartão **Intent**. Se o seu pedido puder ser lido de duas maneiras, escolha uma com **Responder com isto**. Responda a cada pergunta em aberto do cartão com **Responder aqui** e depois envie todas as respostas juntas com o botão no fundo. Depois de acordado, o cartão diz **Acordado**. Para saltar este passo numa missão, envie `#noframe`; `#frame` volta a ativá-lo.
- **Em Adicionar spec.** Descreva o problema e prima **Escrever o intent e uma spec**.
- **Em qualquer spec.** O intent fica por cima da descrição; uma spec sem intent oferece **Adicionar intent**.

Todos os agentes que trabalham na spec leem primeiro o intent.

## Explorar ou Delegar

Um intent acordado oferece dois caminhos:

- **Explorar** constrói-o em conjunto com um agente, e a spec nasce do que construíram. Use-o quando a forma ainda não está clara ou quando precisa de a ver.
- **Delegar** pede ao agente que escreva a spec para a rever, e um rail constrói-a com o [Implement](../pipeline/1-rails-and-jobs.md). Use-o quando já sabe o que quer.

## Iniciar uma sessão Intent

Escolha **Explorar** e depois **Começar a explorar**. O Specrails cria uma cópia separada do projeto, no seu próprio branch, onde o agente pode escrever código. O seu branch principal não é tocado. No quadro aparece uma spec com a etiqueta **Em Intent**; clique na etiqueta para voltar à missão.

Também pode explorar uma spec que já existe: escolha **Explorar com o agente** no menu dela. Quando é entregue, a spec é reescrita a partir do que foi construído e o texto original fica guardado como comentário.

## Manter o controlo enquanto constrói

Uma barra por cima da caixa de mensagem mostra o estado do Intent. Abra-a para ver o branch, os ficheiros alterados e o custo real até agora.

- **Ver alterações** lista todos os ficheiros alterados.
- **Pausar Intent** pára o agente e mantém tudo. **Retomar Intent** continua, mesmo depois de reiniciar a app.
- **Descartar** apaga a cópia, o seu branch e a spec criada para ele, depois de confirmar. Uma spec que já existia volta a ficar como estava.
- **Escreva a qualquer momento** para interromper o agente e redirecioná-lo.
- **Pré-visualizar** abre a sua app quando o agente a iniciou. Peça-lhe que a inicie, se ele não o tiver proposto.

Se a cópia do Intent desaparecer, a barra diz que precisa de revisão. **Fechar este Intent** sai do Intent e mantém o respetivo branch.

Uma missão tem um Intent de cada vez. Fora do Intent, o agente de uma missão não escreve no seu código.

## Trabalhar em vários repositórios

Um Intent pode alterar vários repositórios. O cartão nomeia-os e o agente pode acrescentar outro quando precisar. Cada repositório tem a sua própria cópia, todas com o mesmo nome de branch, e o seu próprio pull request quando passa a um rail. Se um depender de outro, o Specrails regista a ordem pela qual os integrar.

Veja [um projeto, vários repositórios](../getting-started/6-multiple-repositories.md).

## Passar a um rail {#intent-hand-off}

Quando o resultado lhe agradar, prima **Passar a um rail**. Fica disponível quando pelo menos um ficheiro mudou. O cartão **Transforme este Intent numa PR revista** abre com um rail, um motor e um modelo já escolhidos; **Ajustar opções** permite escolher outros. Prima **Lançar** ou **Ainda não** para voltar.

O rail então:

1. Escreve a spec a partir do que construiu.
2. Executa as verificações do projeto.
3. Revê a alteração e corrige o que as verificações ou o revisor indicaram.
4. Arquiva a spec concluída e prepara a entrega.

O resultado aparece na missão como uma entrega para [rever](3-review-and-delivery.md). Com vários repositórios há uma passagem e um pull request para cada um.

Se parar antes da entrega, o seu trabalho está seguro. Use **Voltar ao Intent** para continuar com o agente, que recebe o que correu mal, ou **Relançar** para tentar outra vez. A execução também pode [fazer-lhe uma pergunta](3-review-and-delivery.md#run-questions), por exemplo se deve manter uma alteração que ninguém pediu.

## Verificações antes da revisão {#checks}

A alteração só segue para o revisor depois de as verificações passarem. O Specrails executa os comandos em **Definições do projeto ▸ Comandos de verificação** ou, se não houver nenhuns, as verificações que encontra no repositório, mais as que a própria alteração propõe.

Se uma verificação não puder correr neste computador (falta uma ferramenta ou um registry privado recusa o acesso), a execução pára ou pergunta-lhe o que fazer. Se a sua CI executa essa verificação, abra **Ajustar opções** antes de lançar e ative **Deixar a verificação à CI se uma verificação não puder correr aqui**. A execução continua, o pacote e o pull request dizem que ficou **Não verificado localmente** e deve verificar a CI antes de fazer merge. As verificações que podem correr continuam a ter de passar.

## Jira

Um intent nunca é enviado ao Jira e nada chega ao Jira enquanto explora. Num projeto ligado ao [Jira](../integrations/3-jira-integration.md), a issue é criada quando a entrega chega à revisão.

## Se não conseguir começar

Se **Começar a explorar** estiver desativado, o cartão diz o que falta. Atualize o Specrails Core em **Definições ▸ Atualizações**, se ele pedir uma versão mais recente.
