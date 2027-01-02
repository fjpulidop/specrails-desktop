# As Pendências {#inbox}

O botão **Pendências** na barra de título (**Cmd+Shift+I**, **Ctrl+Alt+I** no Windows e no Linux) abre a lista **Pendências**: tudo, em todos os projetos, o que espera por si. Nada nela avança até responder.

## O que lista

| Item | O que espera por si |
| --- | --- |
| **Um Intent aguarda a sua palavra**, **Uma pergunta espera por si** | Um Intent, ou um plano inteiro, foi lido e espera pelo seu sim, ou por uma resposta que só você pode dar |
| **Não conseguiu começar** | Disse sim à construção de uma Spec ou de um plano, e algo impediu que começasse. A linha diz o quê |
| **Spec parada** | Uma Spec construída sozinha parou e diz que regra a parou. Retome-a em direto, relance-a com mais margem ou descarte-a |
| **Pedida alteração de um critério** | O agente pede para acrescentar, alterar ou retirar um critério. Aceite ou rejeite |
| **Pronta: aguarda a sua palavra** | Uma Spec construída em direto passou todas as verificações e espera pela sua luz verde para entregar |
| **Constatações da revisão ainda o bloqueiam** | As revisões esgotaram-se com constatações que bloqueiam. Entregue com as constatações à vista, ou continue a trabalhar |
| **Plano concluído** | Todas as Specs de um [plano](../building/4-chains.md) estão construídas e o que entregaram ainda não foi integrado. Recebe um só aviso, pelo plano inteiro. Abra-o para ver o que foi construído e integrá-lo |
| **Cadeia à espera de uma Spec parada**, **Cadeia retida** | Uma [cadeia](../building/4-chains.md) não pode continuar sem que você intervenha |
| **Já ninguém a constrói** | O computador que estava a construir uma Spec ou uma cadeia já não é um dos seus. Pode [continuá-la neste](../cloud/2-several-computers.md#continue-here) |
| **Trabalho em pausa** | Esgotou-se um limite de gasto: os rails aguardam até ser reposto ou o aumentar. Veja [os limites de gasto](../insights/1-spend-and-limits.md#daily-budget) |
| **É preciso iniciar sessão**, **O agente está sempre a falhar**, **O Git precisa de si** | As Specs construídas sozinhas precisam de um agente, ou do Git, e só você pode resolver o problema. A linha diz o que fazer e vale por todas: faça-o, clique em **Tentar novamente** e elas [continuam](../building/1-live-or-alone.md#waits) |
| **Ligação perdida · à sua espera** | Uma missão não conseguiu chegar ao seu fornecedor de IA e deixou de tentar. Abra-a para tentar de novo |

Os itens estão agrupados por projeto. Cada linha tem um botão principal, como **Abrir Spec**, **Abrir cadeia**, **Abrir missão**, **Tentar novamente** ou **Aumentar limite**. **Mais ações** oferece **Adiar 1 hora**, **Adiar até amanhã**, **Concluído**, **Marcar como lido** ou **Marcar como não lido**, e silenciar o projeto. Um item adiado ou concluído volta sozinho se o seu estado mudar.

O que espera por si noutro dos seus computadores não aparece aqui: vê-se na Spec ou na missão. Veja [trabalhar a partir de vários computadores](../cloud/2-several-computers.md).

Os mesmos itens chegam ao seu telemóvel no [Companion](../integrations/4-mobile-companion.md) e a qualquer assistente ligado através de [MCP](../integrations/5-mcp-server.md).

Com o Companion fechado, o seu telemóvel também pode avisá-lo do que precisa de si [através da nuvem](../cloud/4-phone-and-notices.md#notices).

## Escolher as notificações {#attention}

O Specrails avisa-o quando algo precisa de si. A forma depende de onde está:

- **Fora da app**: uma notificação do sistema.
- **Na app, noutro sítio**: um aviso pequeno.
- **Já a ver o assunto**: nada.

Em **Definições ▸ Notificações**, **Avisar-me** liga ou desliga tudo. Em **Avisar-me sobre**, escolha aquilo de que quer ser avisado: perguntas e respostas, revisões prontas (uma entrega que espera por si), falhas (uma Spec que parou ou não pode continuar sem si), limites de gasto e trabalho terminado enquanto está fora.

Também pode acrescentar um som, ocultar o **Selo do Dock** (quantos itens das Pendências ainda não viu) ou desligar um projeto. Os itens de um projeto silenciado continuam a aparecer nas Pendências.
