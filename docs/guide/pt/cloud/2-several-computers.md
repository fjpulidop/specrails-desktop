# Trabalhar a partir de vários computadores {#several-computers}

Os computadores que deixar entrar têm os mesmos projetos num perfil. O que faz num vê-se nos outros em segundos, enquanto tiverem o Specrails aberto, e o que começou num pode continuar noutro.

## Abrir os projetos neste computador {#open-projects}

Escolha o perfil na barra de título. Na barra lateral, um projeto que ainda não está neste computador tem **Abrir aqui…**. Diga como:

- **Clonar**: o Specrails clona o repositório a partir do GitHub, com as credenciais Git deste computador.
- **Usar uma pasta**: já tem uma cópia do mesmo repositório.
- **Usar um projeto**: já está no Specrails neste computador. As suas Specs e missões juntam-se às da nuvem.

**Abrir tudo aqui…** abre o perfil inteiro. O Specrails usa o que este computador já tem, clona o resto um a seguir ao outro e deixa-lhe a si o que não consegue fazer, como um repositório que não está no GitHub. Continua mesmo que feche a janela.

Depois escolha **O que falta neste computador**, no menu do perfil, em **Definições ▸ Perfis**. Lista os programas, os inícios de sessão, as variáveis de ambiente e os repositórios de que esses projetos precisam.

## Ver o que os outros estão a fazer

- **Uma Spec ou uma cadeia** diz que computador a está a construir, e uma Spec diz também em que passo está.
- **Uma missão** diz que computador a tem e há quanto tempo o seu agente está a trabalhar. Pode lê-la aqui à medida que cresce: o que o agente diz chega mais ou menos uma vez por minuto.
- **O que espera por si lá** vê-se na Spec ou na missão. Responda nesse computador, ou a partir deste se o outro [aceitar os seus pedidos](3-ask-another-computer.md).

## Continuar aqui {#continue-here}

Só um computador de cada vez constrói uma Spec ou escreve numa missão. Para continuar com ela neste, abra-a e escolha **Continuar aqui**. O outro computador detém-se assim que souber.

Para escolher o computador, abra o menu com o nome dele na caixa onde escreve. Numa missão nova diz onde ela começa; numa aberta, escolher outro computador leva-a para lá. O outro tem de estar ligado e [aceitar pedidos](3-ask-another-computer.md) deste. No telemóvel, o mesmo menu está à esquerda do projeto e, numa missão aberta, aparece ao tocar no título. Os ficheiros anexados neste computador não vão com uma missão que começa noutro.

- **Uma Spec** que estava a ser construída espera aqui, parada, até a iniciar. Parte do que já estava entregue ou, se não havia nada, do branch do projeto. O trabalho por entregar fica no outro computador.
- **Uma Spec de uma cadeia** vem com a cadeia inteira, que espera até a lançar de novo.
- **Uma missão** continua a partir das suas mensagens. O agente daqui sabe o que foi dito, não o que o outro recordava além disso, e as alterações que não foram enviadas para o repositório ficam lá.
- **Uma missão que está a construir uma Spec** vem com essa Spec. O Specrails avisa-o antes de você dizer que sim.

## Decidir entre duas alterações {#conflicts}

O Specrails junta o que cada computador alterou. Só lhe pergunta quando a mesma coisa mudou em dois deles: o menu diz **Precisa da sua atenção**, e **Definições ▸ Perfis** mostra as duas versões. Escolha **Manter esta** ou **Usar a outra**. Se uma delas só se puder ler, copie o que precisar e escolha **Fechar**.

Se dois computadores deram o mesmo número a duas Specs, uma delas recebe outro e o Specrails avisa-o.

## Sem ligação {#offline}

Se este computador não conseguir chegar à nuvem, você continua a trabalhar. O que alterar espera aqui e sobe quando a ligação voltar, e uma construção que já tinha começado continua.

Já para iniciar uma construção, para entregar, para integrar e para continuar aqui o que outro computador tem, precisa de ligação.

## O que gastam {#spending}

Quando outro computador gastou alguma coisa, as **Estatísticas** somam tudo e dizem, por baixo do total, quanto gastou cada um. No topo, escolha **Todos os computadores** ou **Este computador**. Os outros partilham o que gastaram por dia, não cada chamada, por isso **Top Specs** e **Todas as invocações** só mostram o que este computador fez.

Os limites de gasto aplicam-se a cada computador em separado. Com um limite diário de 10 dólares, dois computadores podem gastar 20 entre os dois. Uma Spec que continuar noutro volta a ter lá o limite inteiro.

## Bom saber

- **Um computador desligado guarda o que estava a fazer**, e continua quando voltar. Se não vai voltar, [retire-o](5-keys-and-account.md#remove): as [Pendências](../getting-started/7-the-inbox.md) dos outros dizem então **Já ninguém a constrói**, e você pode continuá-la.
- **Atualize o Specrails em todos.** Num computador com uma versão mais antiga, um perfil escrito por uma mais recente só pode ser lido, não alterado.
- **Os comandos esperam pelo seu sim.** Uma verificação ou uma prova escrita noutro computador não corre neste até a aceitar, em **Definições do projeto ▸ Comandos de verificação** ou ao lançar a Spec.
- **O que elimina é eliminado em todos.** Uma Spec ou uma missão que elimine vai para **Eliminados recentemente** em cada computador.
