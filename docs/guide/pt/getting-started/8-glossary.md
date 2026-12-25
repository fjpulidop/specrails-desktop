# Glossário {#glossary}

Vem do Claude Code ou do Codex? O Specrails mantém a sua forma de trabalhar, uma conversa com um agente sobre o seu repositório, e acrescenta algumas palavras à volta. Cada uma corresponde a algo que já conhece.

| Specrails | No seu CLI | O que o Specrails acrescenta |
| --- | --- | --- |
| Missão | O seu chat | Guardada por projeto, com o histórico e as Specs que definiu |
| Intent | O que diz ao agente antes de ele começar | Escrito num cartão, com o que será verdade quando estiver pronto, e lido com olhos novos antes de ser construído |
| Spec | O prompt que colaria | Guardada, com critérios que precisam, cada um, de uma prova antes da entrega |
| Rail | Uma sessão que deixa a correr | O agente constrói uma Spec sozinho, dentro das suas regras, até a entregar |
| Cadeia | Várias sessões, umas a seguir às outras | Specs construídas por ordem num só branch, que acabam num só pull request |
| Quadro | A sua lista de issues | Todas as Specs com o seu estado, e os rails que as constroem |
| [Perfil na nuvem](../cloud/1-profiles.md) | O que copia à mão para o seu outro computador | Os mesmos projetos, Specs e missões em todos os seus computadores, e no seu telemóvel |

## Missão {#mission}

Uma missão é o seu chat: uma conversa com um agente, fixada a um projeto, como no Claude Code ou no Codex. Escolhe o fornecedor, o modelo e o esforço. O agente lê o seu repositório e responde com as suas palavras. Uma missão guarda todo o histórico, por isso pode voltar a ela. Veja [a sua primeira missão](../missions/1-first-mission.md).

## Intent {#intent}

Um Intent é aquilo que você quer, escrito antes de se construir seja o que for: o que será verdade quando estiver pronto, como se comprova cada coisa e o que foi decidido em seu lugar. O agente escreve-o depois de ver o seu projeto; você responde ao que só a si cabe decidir e diz que sim uma só vez. O Auto Check lê-o antes, para garantir que o poderia construir alguém que nunca viu a conversa. Com o seu sim torna-se uma Spec. Veja [do Intent à Spec](../missions/2-from-intent-to-spec.md).

## Spec {#spec}

Uma Spec é um Intent guardado: o que construir e porquê, nunca como. Os seus critérios só mudam por emenda. Enquanto é construída, vai reunindo decisões, provas, verificações e revisões, e a sua entrega acaba num pull request. Veja [as Specs e o Quadro](../specs/1-specs-and-the-board.md).

## Rail {#rail}

Um rail é uma Spec a ser construída sozinha: o mesmo agente e a mesma conversa, sem ninguém presente. Um supervisor mantém o agente em andamento e obriga-o a cumprir as regras da Spec: um limite de tempo e de gastos, as verificações do projeto e mais algumas. Pode deixar vários rails a trabalhar durante a noite e ver de manhã o que entregaram, na app ou no telemóvel. Escreva na sua conversa e continua em direto, consigo. Veja [em direto ou sozinho](../building/1-live-or-alone.md).

## Cadeia {#chain}

Uma cadeia são várias Specs guardadas construídas umas a seguir às outras, num só branch, que acabam num só pull request. A seguinte começa quando a anterior está entregue e as suas verificações passam. Veja [as cadeias](../building/4-chains.md).

## Quadro {#board}

O Quadro mostra as suas Specs, cada uma com o seu estado, e os rails que as constroem. A Missão serve para conversar; o Quadro, para ver tudo de uma vez. Alterne entre os dois no topo da barra lateral. Veja [orientar-se na app](5-the-dashboard-tour.md).

## O que aparece, e quando {#interface-level}

Uma instalação nova começa como um chat: uma missão com o seu repositório, como no seu CLI. O resto aparece quando passa a ser útil:

- **Specs**: assim que existe uma Spec ou uma cadeia de Specs.
- **Rails**: assim que uma Spec é construída sozinha num rail.
- **O Quadro**: com qualquer um dos dois.

Abrir qualquer um deles uma vez mantém-no visível. Para ver tudo já, escolha **Mostrar tudo** no fundo da barra lateral, ou **Definições ▸ Aparência ▸ Interface ▸ Mostrar tudo**. Uma instalação que já estava em uso mantém a interface completa. Os clientes MCP podem alterar a mesma definição com `specrails_settings` (secção `interface`).

As notas «Vem do Claude Code ou do Codex?» aparecem uma vez cada, da primeira vez que encontra um conceito. **Mostrar as dicas outra vez**, nas mesmas definições, trá-las de volta.
