# Pôr em fila, orientar e perceber as verificações

Pode preparar a mensagem seguinte enquanto um agente trabalha, ou orientá-lo de imediato. Enviar uma mensagem nunca pára o agente.

## Pôr em fila ou orientar

Enviar durante uma execução põe a mensagem em fila para o turno seguinte. As mensagens pendentes oferecem **Orientar**, eliminar e **Editar**. Com o compositor vazio, **↑**/**↓** também percorre a fila, para poder editar no próprio sítio uma mensagem em fila; eliminar uma mostra **Anular** durante alguns segundos. A edição usa o compositor, para que as referências, os anexos e o rascunho possam ser recuperados. Quando a entrega já está em curso, estas ações ficam desativadas para não alterar uma mensagem que o agente pode já ter recebido.

Com o Claude e o Codex, o agente recebe uma mensagem orientada enquanto trabalha. Os outros motores recebem-na no próximo ponto seguro ou no início do turno seguinte. Orientar não desfaz o que o agente já fez.

## Ler as confirmações de entrega

| Ícone | Significado |
| --- | --- |
| Um visto cinzento | **Enviado ao agente**: a preparar a entrega |
| Dois vistos cinzentos | **Entregue ao agente**: a mensagem chegou |
| Dois vistos verdes | **Lido pelo agente**: o agente confirmou que leu a mensagem |

Passe o cursor sobre a confirmação para ver a explicação. Uma resposta posterior do modelo não prova, por si só, que uma correção foi lida. A **Entrega não confirmada** não é reenviada em silêncio; veja a mensagem antes de decidir o que voltar a enviar.

Use **Parar** quando quiser que o agente deixe de trabalhar.

Para limitar o que o agente pode fazer sozinho, mude o seu [nível de permissão](1-first-mission.md#permission-levels).

## Teclado e comandos

**Esc** interrompe o turno em andamento: um aviso oferece **Desfazer** por um instante, e um segundo **Esc** o para na hora. **⌘↵** (Ctrl+Enter no Windows e no Linux) envia mesmo com um menu aberto, e **⌘K** (Ctrl+K) devolve o cursor ao editor.

Digite **/** no início do editor para ver os comandos: `/model`, `/effort`, `/plan`, `/compact` (ou `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`. Qualquer outro texto que comece com **/** é enviado ao agente como foi digitado. Digite **@** para mencionar um arquivo, uma spec ou uma execução: `@spec:`, `@run:` e `@file:` restringem a lista, e basta que as letras estejam em ordem (`@agcomp` encontra `AgentComposer.tsx`).

Enquanto o agente trabalha, cada chamada de ferramenta aparece como uma linha com sua duração; selecione-a para ver a entrada e a saída completas. As edições de arquivos mostram suas alterações em linha.
