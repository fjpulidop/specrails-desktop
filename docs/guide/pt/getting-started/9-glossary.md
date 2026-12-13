# Glossário {#glossary}

Vem do Claude Code ou do Codex? O Specrails mantém a sua forma de trabalhar, uma conversa com um agente sobre o seu repositório, e acrescenta algumas palavras à volta. Cada uma corresponde a algo que já conhece.

| Specrails | No seu CLI | O que o Specrails acrescenta |
| --- | --- | --- |
| Missão | O seu chat | Guardada por projeto, com o histórico, os recibos e o trabalho que lançou |
| Intent | Uma sessão no seu próprio ramo | Um worktree próprio e, ao passá-lo, uma verificação e uma pull request |
| Spec | O prompt que colaria | Por escrito, com critérios de aceitação verificados |
| Rail | Um script que conduz uma sessão por si | Constrói e entrega uma spec, em paralelo com outros rails |
| Loop | Os passos desse script | Receitas reutilizáveis: planear, construir, verificar, rever |
| Quadro | A sua lista de tarefas | Specs e rails lado a lado, com o trabalho em curso |

## Missão {#mission}

Uma missão é o seu chat: uma conversa com um agente, fixada a um projeto, como no Claude Code ou no Codex. O agente lê o seu repositório e responde com as suas palavras. Uma missão guarda todo o histórico, por isso pode voltar a ela, e mostra no mesmo sítio o trabalho que lançou (execuções, entregas, processos).

## Intent {#intent}

Um Intent é uma sessão do Claude Code ou do Codex no seu próprio worktree, que o Specrails pode verificar e entregar. Constroem a alteração juntos no chat enquanto o seu ramo fica intacto. Quando estiver satisfeito, **Passar a um rail** transforma o que foi construído numa spec, verifica-o e prepara uma pull request.

Antes de qualquer spec, o agente combina consigo um *intent*: um cartão curto com o problema, o resultado e como saberá que funcionou. A partir desse cartão escolhe **Explorar** (uma sessão Intent) ou **Delegar** (o agente escreve a spec e um rail constrói-a). Veja [o modo Intent](../missions/6-intent-mode.md).

## Spec {#spec}

Uma spec é a encomenda escrita de uma alteração: um título, o quê e o porquê, e critérios de aceitação. Pense no prompt que colaria numa sessão, guardado, versionado e verificável. Os rails constroem specs e verificam o resultado com os seus critérios. Veja [specs e o backlog](../specs/1-specs-and-the-backlog.md).

## Rail {#rail}

Um rail é um pipeline reutilizável que constrói e entrega uma spec. Executa um loop num worktree isolado e termina numa pull request ou num merge local que decide. Vários rails avançam em paralelo, cada um na sua própria cópia do repositório, por isso pode deixar trabalho a correr durante a noite e revê-lo de manhã, na app ou no telemóvel. Veja [rails e jobs](../pipeline/1-rails-and-jobs.md).

## Loop {#loop}

Um loop é a receita que um rail segue, passo a passo: por exemplo planear, construir, verificar e rever. É o que, de outro modo, escreveria numa sessão, um prompt de cada vez. Use os loops incluídos ou crie os seus em **Loops**. Veja [o Loop Builder](../pipeline/5-the-loop-builder.md).

## Quadro {#board}

O Quadro mostra as suas specs e rails lado a lado, como uma lista de tarefas que também faz o trabalho. A Missão serve para conversar; o Quadro, para ver tudo de uma vez. Alterne entre os dois no topo da barra lateral. Veja [Missão e Quadro](5-the-dashboard-tour.md).

## O que aparece, e quando {#interface-level}

Uma instalação nova começa como um chat: uma missão com o seu repositório, como no seu CLI. O resto aparece quando passa a ser útil:

- **Specs e o Quadro**: assim que existe uma spec (o agente escreve uma, ou o seu repositório já as tem).
- **Rails e jobs**: assim que uma spec está num rail ou algo já foi executado.
- **Intent**: da primeira vez que o agente lhe propõe um, normalmente quando pede uma alteração para construir isolada ou em paralelo.
- **Loops**: assim que cria um loop ou um loop já foi executado.

Abrir qualquer um deles uma vez mantém-no visível. Para ver tudo já, escolha **Mostrar tudo** no fundo da barra lateral, ou **Definições ▸ Aparência ▸ Interface ▸ Mostrar tudo**. Uma instalação que já estava em uso mantém a interface completa. Os clientes MCP podem alterar a mesma definição com `specrails_settings` (secção `interface`).

As notas «Vem do Claude Code ou do Codex?» aparecem uma vez cada, da primeira vez que encontra um conceito. **Mostrar as dicas outra vez**, nas mesmas definições, trá-las de volta.
