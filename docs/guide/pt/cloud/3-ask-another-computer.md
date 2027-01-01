# Pedir a outro computador que construa {#ask-another-computer}

Pode estar num computador e deixar o trabalho a outro dos seus: pede no portátil, e o de casa constrói. Trabalha com os seus próprios agentes, e o que gasta conta lá.

## Ativar lá os pedidos {#accept-orders}

No início, nenhum computador aceita pedidos de outro. Isso ativa-se no próprio computador que vai fazer o trabalho:

1. Nesse computador, abra **Definições ▸ Perfis** e procure **Pedidos dos seus computadores e telemóveis**.
2. Na lista, ative o interruptor do computador a partir do qual vai pedir. Se as letras dos dois nunca foram comparadas lá, o Specrails pede-lhe que o faça primeiro.
3. Leia o que está a permitir e escolha **Aceitar os seus pedidos**.

Vale num só sentido. Se quiser que cada um possa pedir ao outro, ative-o nos dois. Desativa-se no mesmo sítio.

## Escolher onde construir {#where}

**Deixá-lo construir sozinho…**, numa Spec, e **Construir o plano…**, numa cadeia, têm uma lista chamada **Onde**: **Este computador** e os outros. Escolha outro, e o Specrails pergunta a esse computador o que tem. Vê o que falta lá, que agentes e modelos pode usar e quantas Specs já tem em rails. Depois escolha **Lançar em** esse computador.

Lá, uma Spec é sempre construída [sozinha, num rail](../building/1-live-or-alone.md), com as suas regras. Pode acompanhá-la a partir daqui.

## Agendar lá {#schedule-there}

Se um projeto está no Specrails Cloud, as suas Specs podem começar noutro dos seus computadores. Escolha-o no canto superior direito de [Agendadas](../building/7-scheduled.md) para ver o que tem e alterá-lo daqui, ou em **Onde** quando agenda ou lança.

- Tem de estar ligado, com o Specrails aberto e atualizado, ter o projeto e [aceitar o que lhe pede a partir deste](#accept-orders). Se não responder, nada fica pendente: tente de novo.
- A hora, os agentes e o plano são os desse computador.
- O que vê dele é como estava na última leitura. **Atualizar** lê-o de novo.
- Uma Spec que tinha hora neste computador perde-a quando lhe dá uma lá.

## O que pode pedir {#what-you-can-ask}

- **Para uma Spec**: construí-la, pará-la, aceitar ou rejeitar a alteração de um critério, entregá-la ou descartá-la. A partir de um computador, descarta-se depois de parada; a partir do telemóvel, também enquanto está a ser construída, e nesse caso é parada antes.
- **Para uma cadeia**: lançá-la ou pausá-la.
- **Para uma missão**: escrever ao seu agente, responder ao que ele pergunta ou interrompê-lo.
- **Para o que está agendado**: [dar-lhe uma hora, alterá-lo ou lançá-lo já](#schedule-there).

O pedido faz-se no próprio sítio: no painel da Spec, no cartão da cadeia ou na missão. Se a Spec, a cadeia ou a pergunta já não estiver como a viu, o outro computador não faz nada e avisa-o.

## O que não pode pedir

Esta lista é tudo o que há. Nenhum pedido pode integrar, enviar um comando, nem mudar as regras ou os limites de gasto desse computador. Das suas definições, só duas: ficar acordado enquanto trabalha e quantas Specs constrói ao mesmo tempo. Mas as definições, as regras e os limites de um projeto de um perfil são os mesmos em todos os seus computadores: se mudar algum aqui, muda lá. Quando um agente pergunta antes de fazer algo fora do Specrails, responda-lhe no computador onde ele está a trabalhar. A partir do [seu telemóvel](4-phone-and-notices.md), com esse computador ligado, também pode integrar e mudar as definições, as regras e os limites dos seus projetos.

## Quando esse computador não responde {#no-answer}

O outro computador tem de estar ligado, ativo e com o Specrails a correr. Fechar a janela não fecha o Specrails: continua a correr na barra de menus num Mac, e na área de notificação no Windows e no Linux. Se esse computador não estiver disponível, o que pediu espera por ele uma hora, ou dez minutos se era para parar alguma coisa. Entretanto pode escolher **Cancelar**. Passado esse tempo já não é feito, e o Specrails diz que o computador não estava disponível.

**Pedidos enviados e recebidos**, em **Definições ▸ Perfis**, lista os últimos 90 dias nos dois computadores: o que foi pedido, quando e como acabou. O que dizia uma mensagem não fica lá guardado.

## Bom saber

- **Deixe-o ativo.** Ative lá [Manter o computador ativo](../insights/4-background-processes.md). Um portátil com a tampa fechada pode entrar em suspensão na mesma.
- **Constrói a partir do repositório remoto.** Faça primeiro push do que o outro computador deve ter.
- **Comandos.** Ao lançar lá, ficam também lá aceites os comandos do projeto que já tinha aceitado aqui. Qualquer outro trava o lançamento até o aceitar nesse computador.
- **Os limites que contam são os dele.** Se um limite de gasto desse computador estiver esgotado, não lança nada.
- **O seu telemóvel também pode pedir**, se esse computador aceitar os pedidos dele. Veja [o seu telemóvel através da nuvem](4-phone-and-notices.md).
