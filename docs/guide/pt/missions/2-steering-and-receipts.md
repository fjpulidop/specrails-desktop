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
