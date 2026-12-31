# Do Intent à Spec

Diga o que quer. O agente vê o seu projeto e põe o seu pedido por escrito como um **Intent**: o que poderá fazer e como saberá que está pronto. Você lê um cartão e prime um botão. A partir daí é uma **Spec**: aquilo que o agente constrói e aquilo com que o trabalho dele é verificado.

## O que acontece

1. **Você diz o que quer**, pelas suas palavras, numa missão.
2. **O agente vê o seu projeto.** Enquanto define, só lê: não pode alterar nada. Se a sua pasta estiver atrás do [branch de integração](../building/5-checkouts-and-ports.md) de onde parte a construção, vê o que há nesse branch, e o cartão avisa.
3. **Apresenta o Intent** num cartão. Uma linha por cima da caixa de mensagem mostra-o, e o painel abre-se sozinho da primeira vez; **Esc** fecha-o.
4. **O Auto Check lê-o** com olhos novos, e o agente resolve o que surge.
5. **Você diz que sim.** Não é preciso esperar pela leitura: prima o botão, e tudo avança assim que o Intent for lido. Se surgir algo a que só você pode responder, nada avança, e o cartão diz-lho.

## O que diz o cartão

| No cartão | O que lhe diz |
| --- | --- |
| O título e a primeira linha | O que poderá fazer quando estiver pronto |
| **Cabe-lhe decidir** | Aquilo a que só você pode responder, três perguntas no máximo |
| **Quando estiver feito** | Os critérios: o que tem de ser verdade, uma linha cada, e como se comprova |
| **O que farei se não disser nada** | O que o agente decidiu por si, porquê, e a outra forma de o fazer |
| **Como o vai ver** | A primeira coisa a fazer para o ver a funcionar |
| **Atenção** | Por cima dos botões: o que não se pode desfazer, ou o que outras pessoas vão notar |
| **O que vem depois** | O que pediu e este Intent deixa para mais tarde |
| No fim, recolhido | **Problema**, **O que deixo de fora**, **O que é preciso respeitar**, **O que encontrei** no projeto e o que disse o **Auto Check** |

Um Intent diz o quê e porquê, nunca como. Se uma parte do como for importante para si, diga-a: vai para **O que é preciso respeitar**. Quando um ecrã muda de forma, o agente junta um esboço sem que seja preciso pedir. Com vários repositórios, o cartão diz também quais o trabalho altera.

## Responda ao que lhe cabe

Cada pergunta traz as respostas que fazem sentido no seu projeto, e um exemplo com números quando ajuda. Escolha uma, escreva a sua em **Outra coisa…** ou escolha **Deixar o agente decidir**. O que a sua resposta acrescenta ou retira lê-se logo por baixo da pergunta. Se mudar algo que não estava preparado, o agente escreve-o e tudo é lido de novo; se entretanto disser que sim, o seu sim espera por isso.

Uma resposta só é **Recomendada** quando as suas próprias palavras ou o seu projeto a pedem, ou quando quase toda a gente a escolheria. Se não mexer na pergunta, o seu sim aceita essa resposta, e o cartão di-lo ao lado dos botões. Quando cada resposta lhe daria algo diferente, nenhuma é recomendada e a pergunta espera por si: enquanto não lhe responder, nada é guardado nem construído.

## Altere o que não lhe agradar

- **O que o agente decidiu**: escolha a outra forma, ou escreva o que quer em vez disso. **Deixar como estava** volta atrás.
- **Um critério**: escreva por cima, retire-o, ou escolha **Adicionar um critério**.
- **Tudo o resto**: escreva por cima no cartão, ou diga-o ao agente na conversa.

O que altera à mão é lido de novo antes de ser construído. Se o agente reescrever algo escrito por si, o cartão mostra o que dizia antes.

Há critérios que só você pode julgar, como «tem um aspeto calmo». Dizem **Cabe-lhe julgar** e nunca retêm uma entrega: a entrega lista-os para que os veja.

Um Intent pode continuar noutra missão: abra uma e peça-o pelo número, como #12. A partir daí está lá, e a missão de onde veio diz para onde foi.

## Diga que sim

Um só clique aceita o cartão inteiro e guarda-o como Spec. Não há nada para aceitar um a um.

- **Construir agora**: o agente constrói-a nesta conversa, consigo.
- **Deixá-lo construir sozinho**: vai para um rail, numa missão própria, e você continua com outra coisa. A missão onde a definiu é arquivada e a nova ocupa o seu lugar. Fica se tiver mais alguma coisa pendente, e volta se desfizer. **Limites…** define o tempo e o dinheiro que o agente pode usar no máximo.
- **Só guardar**: para a construir noutro dia.

Dizê-lo na conversa também conta: «avança», «deixa-o a construir». A Spec guarda as palavras com que disse que sim.

**Desfazer** retira o seu sim enquanto não houver nada construído. Veja [em direto ou sozinho](../building/1-live-or-alone.md).

## O que faz o Auto Check

O Auto Check é um segundo leitor. Conhece o que escreveu, mas não o que o agente lhe respondeu. Lê o Intent como o leria um agente que tivesse de o construir sozinho, e assinala o que é vago, o que nenhum critério cobre e o que teria de adivinhar. O agente da sua missão responde ao que o projeto já responde e corrige o resto; o que só você sabe passa a ser uma pergunta do cartão. O Auto Check lê duas vezes no máximo, e da segunda só o que mudou. Se não for possível ler o Intent, o cartão diz porquê e oferece **Tentar novamente**. Quando é algo passageiro, como ficar sem ligação, o sim que já deu mantém-se: a leitura é repetida automaticamente e, assim que terminar, segue em frente.

O que ficou resolvido está no fim do cartão, em **Auto Check**. Se ainda houver algo que ele mudaria, escolha **Usar**, **Deixar o agente resolver** ou **Está bem assim**. Também pode dizer que sim com isso pendente. Se surgir enquanto o seu sim espera pela leitura, o cartão mostra-lho primeiro e pede um segundo clique.

**Lançar o Auto Check e guardá-lo**, em **Mais ações** enquanto restar alguma coisa, continua sem si: fica com as respostas recomendadas, resolve o que está assinalado e guarda a Spec. Não começa a construir, e detém-se se restar algo a que só você pode responder.

## Pequenas alterações

Quando o agente vê que há pouco a fazer, o cartão diz **Pequena alteração** e é mais curto. O resto está em **Detalhes**, que diz quantas decisões o agente tomou por si. É lido uma vez e construído com menos cerimónia, mas com as mesmas garantias: a sua própria cópia, uma prova de cada critério, uma revisão independente e um pull request. **Ver com mais atenção** trata-o como qualquer outro.

## Um plano de várias Specs

Para algo maior, o agente define a primeira parte, uma que possa usar assim que estiver pronta, e anota em **O que vem depois** tudo o resto que mencionou. Com **Definir também isto**, por baixo dessa lista, o agente escreve o resto e você fica com um plano: vários Intents por ordem, a começar pelo que tem à sua frente, tal como o deixou. Pode aceitar esse primeiro sem esperar pelos outros. Um único cartão mostra os passos do plano, cada um com o que poderá fazer quando estiver pronto, e o que tem de decidir para começar. O que perguntam os passos seguintes e o que o agente decidiu ocupam uma linha cada, que se abre. Abra um passo para o ler inteiro ou para o alterar. O que vários passos perguntam é perguntado uma só vez.

**Construir o plano** aceita-o e começa pelo primeiro passo, aqui consigo; os outros seguem sozinhos, um a seguir ao outro, como uma [cadeia](../building/4-chains.md). O que ainda precisar de uma resposta sua espera por ela quando chegar a sua vez. **Deixá-lo construir sozinho** constrói-os todos sem si, e **Só guardar** deixa-os guardados.

## Specs sem conversa

Um assistente ligado por [MCP](../integrations/5-mcp-server.md) também pode apresentar um Intent. É lido da mesma forma, e o sim continua a ser seu. Uma Spec antiga sem critérios abre-se como Intent da primeira vez que a construir.
