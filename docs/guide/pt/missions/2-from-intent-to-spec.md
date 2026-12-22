# Do Intent à Spec

Antes de se construir seja o que for, o agente escreve o que quer como um **Intent**. Quando estiver completo e o tiver aceitado, guarde-o como **Spec**: a partir daí é isso que o agente constrói, e os seus critérios só mudam por emenda.

## O cartão Intent

Quando o agente o tiver percebido, apresenta o Intent. Uma linha por cima da caixa de mensagem mostra-o, e o **painel da Spec** abre-se sozinho da primeira vez. Pode corrigir cada campo à mão, ou dizendo-o ao agente.

| Campo | O que leva |
| --- | --- |
| **Título** | Uma linha que o nomeia |
| **Problema** | Porque vale a pena fazê-lo |
| **Resultado** | O que será verdade quando estiver feito |
| **Critérios** | Cada um, algo que qualquer pessoa pode observar e responder sim ou não |
| **Restrições** | O que tem de ser respeitado: técnica, compatibilidade, estilo |
| **Fora do âmbito** | O que não se deve tocar |
| **Perguntas em aberto** | O que o agente não conseguiu resolver lendo o código |
| **Repositórios** | Com vários repositórios: os que o seu trabalho altera |

Um Intent diz o quê e o porquê, nunca o como. O como é do agente. Se precisar de impor parte do como, coloque-a em **Restrições**. Num projeto com vários repositórios, **Repositórios** diz quais o seu trabalho altera. O agente deteta-os lendo o código; pode corrigi-los no Intent, ou na Spec guardada até ser construída. Sem eles não se guarda nem se constrói.

## Aceitar os critérios

Os critérios são seus. O agente propõe a redação, marcada **Redigido pelo agente**; nenhum conta até o **Aceitar** (**Aceitar os N pendentes** aceita-os todos). Pode alterar, remover ou **Adicionar um critério**.

Cada critério tem um tipo:

- **Verificável**: um teste ou alguma evidência o mostrará.
- **Cabe-lhe julgar**: só o utilizador pode dizer se é cumprido, por exemplo «tem um aspeto calmo». Nunca retém uma entrega; a entrega lista-o para que o veja.

## Resolver as perguntas em aberto

Responda a cada pergunta, ou escolha **Decide tu**: o agente decidirá enquanto constrói e registará porquê.

## Verificar com um leitor novo

Antes de ser guardado, o Specrails entrega o Intent a um leitor novo: outro modelo que não viu a sua conversa, exatamente como o receberia um agente que o construísse sozinho. O leitor assinala critérios vagos, partes do resultado que nenhum critério cobre e tudo o que teria de adivinhar. Pode sugerir dividir um Intent que contenha dois resultados independentes.

Cada marca fica junto ao que afeta. Escolha **Usar a sugestão** ou **Adicionar como critério**, reescreva o texto pela sua mão, ou escolha **Está bem assim**. Uma marca que faz uma pergunta tem o seu próprio campo de resposta: escreva a sua resposta ou escolha **Deixe-o ao agente**. Em ambos os casos passa a ser uma das perguntas em aberto. O agente na conversa vê as mesmas marcas e pode ajudar a resolvê-las. **Verificar com um leitor novo** volta a lê-lo; depois da primeira leitura, só se lê o que mudou.

## Deixar o Auto Check tratar disso

O **Auto Check** resolve tudo por si, passagem após passagem, até guardar a Spec. Aceita os critérios, deixa todas as perguntas ao agente, usa as sugestões do leitor e faz com que se volte a ler o que mudou. O botão mostra a passagem em curso. Faz no máximo 4 passagens, e cada uma é uma chamada ao modelo da missão.

Precisa de um título, um problema, um resultado e pelo menos um critério (e dos repositórios, se houver vários). **Parar** interrompe-o, e editar o Intent também; o que já tinha resolvido fica. Se algo não puder ser resolvido sem si, para e diz-lho. No fim lista os critérios que reescreveu ou acrescentou e as perguntas que deixou ao agente: veja-os antes de construir, porque ainda não os leu.

Num plano com vários Intents, **Auto Check dos N** faz o mesmo com todos, por ordem, e guarda cada um. Se um precisar de si, deixa-o e segue para o próximo; **Parar** termina todo o percurso. Depois, cada linha diz o que foi resolvido nessa Spec. Nunca lança o plano.

## Guardá-lo

**Antes de o poder guardar** lista o que falta: um título, um problema, um resultado, pelo menos um critério, critérios à espera da sua aceitação, perguntas nem respondidas nem deixadas ao agente, e marcas do leitor por resolver. Quando não faltar nada, **Guardar como Spec**.

Uma Spec guardada recebe o seu número e aparece no Quadro. Depois construa-a: **Construí-la em direto** ou **Lançar num rail…**. Veja [em direto ou sozinho](../building/1-live-or-alone.md). Ou deixe-a guardada e construa-a mais tarde.

## Um plano de várias Specs

Para algo maior, o agente pode apresentar vários Intents por ordem: um plano. Uma faixa por cima da caixa de mensagem mostra-o (**Plano de N Specs**). Cada Intent é aceite, lido e guardado como qualquer outro. Quando estiverem todos guardados, o plano pode ser lançado como uma [cadeia](../building/4-chains.md).

## Specs sem conversa

Um assistente ligado por [MCP](../integrations/5-mcp-server.md) também pode apresentar um Intent. Passa pelas mesmas verificações, e guardá-lo continua a ser decisão sua. Uma Spec antiga sem critérios abre-se como Intent da primeira vez que a construir.
