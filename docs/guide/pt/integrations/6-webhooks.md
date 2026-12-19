# Avisar outras ferramentas com webhooks

Um webhook envia uma mensagem a outra ferramenta, como um chat de equipa ou a sua CI, quando uma Spec muda de estado. Configure-os em **Definições ▸ Webhooks**.

## Adicionar um

1. Introduza o **URL do webhook**.
2. Escolha os eventos: **Spec iniciada** (está a ser construída, em direto ou sozinha), **Spec entregue**, **Spec parada**, **Spec fechada** e **Spec descartada**.
3. Opcionalmente, adicione um segredo de assinatura. Cada pedido é então assinado no cabeçalho `X-Specrails-Signature`, para que o recetor possa verificar que vem do seu Specrails.
4. Escolha **Adicionar webhook** e depois **Enviar ping de teste** para o experimentar.

**Desativar** pausa um webhook sem o remover.

## O que transporta

Cada mensagem indica o evento e a Spec: o seu número e título, o estado que deixou e aquele a que chegou, se é construída em direto ou sozinha, a regra que a parou e a sua pull request depois de entregue. Nunca transporta o texto da Spec, o seu código nem as suas conversas. Os pedidos saem do seu computador, por isso o endereço tem de ser acessível a partir dele.
