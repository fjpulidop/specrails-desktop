# Pôr em fila, orientar e ler os recibos

Pode preparar a mensagem seguinte enquanto um agente trabalha, ou orientá-lo de imediato. Enviar uma mensagem nunca para o agente.

## Pôr em fila ou orientar

Numa missão de um projeto, o que escreve enquanto o agente trabalha junta-se ao que ele está a fazer: lê a sua mensagem no próximo passo, sem parar. Para deixar uma mensagem para o turno seguinte, comece-a com `/queue`. Numa missão sem projeto, o que envia enquanto o agente trabalha espera pelo turno seguinte.

As mensagens em espera oferecem **Orientar**, eliminar e **Editar**. Com a caixa de mensagem vazia, **↑**/**↓** também percorre a fila, para poder editar no próprio sítio uma mensagem em fila; eliminar uma mostra **Desfazer** durante alguns segundos. Quando a entrega já está em curso, estas ações ficam desativadas para não alterar uma mensagem que o agente pode já ter recebido.

Com o Claude e o Codex, o agente recebe uma mensagem orientada enquanto trabalha. Os outros motores recebem-na no próximo ponto seguro ou no início do turno seguinte. Orientar não desfaz o que o agente já fez.

Escrever na conversa de uma Spec que está a ser construída sozinha volta a pô-la em direto: o agente responde-lhe e deixa de continuar por si. Veja [em direto ou sozinho](../building/1-live-or-alone.md).

## Ler os recibos de entrega

| Ícone | Significado |
| --- | --- |
| Um visto cinzento | **Enviado ao agente**: a preparar a entrega |
| Dois vistos cinzentos | **Entregue ao agente**: a mensagem chegou |
| Dois vistos verdes | **Lido pelo agente**: o agente confirmou que leu a mensagem |

Passe o cursor sobre o recibo para ver a explicação. Uma resposta posterior do modelo não prova, por si só, que uma correção foi lida. A **Entrega não confirmada** não é reenviada em silêncio; veja a mensagem antes de decidir o que voltar a enviar.

## Teclado e comandos

**Esc** interrompe o turno em curso: um aviso oferece **Desfazer** por um instante, e um segundo **Esc** para-o de imediato. **⌘↵** (Ctrl+Enter no Windows e no Linux) envia mesmo com um menu aberto, e **⌘K** (Ctrl+K) devolve o cursor à caixa de mensagem.

Escreva **/** no início da caixa de mensagem para ver os comandos: `/model`, `/effort`, `/plan`, `/compact` (ou `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`. Qualquer outro texto que comece com **/** é enviado ao agente tal como o escreveu. Escreva **@** para mencionar um ficheiro ou uma Spec: `@spec:` e `@file:` restringem a lista, e basta que as letras estejam por ordem (`@agcomp` encontra `AgentComposer.tsx`).

Enquanto o agente trabalha, o que escreve aparece à medida que o escreve, e o que faz entre dois textos ocupa uma única linha: o que leu, executou e editou, e quanto tempo demorou. Abra-a para ver cada passo com a sua entrada e a sua saída. As edições de ficheiros mostram aí as suas alterações.

Uma resposta longa que chega de uma só vez fica na primeira linha, para a poder ler desde o início; **Ir para o fim** leva ao final. Se subir, a conversa fica onde a deixou. As imagens aparecem na conversa: as que anexa, na sua mensagem, e as que o agente mostra dos ficheiros do seu projeto, na resposta dele. Clique numa imagem para a ver inteira.
