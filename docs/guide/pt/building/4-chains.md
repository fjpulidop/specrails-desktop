# Cadeias

Uma cadeia são várias Specs guardadas, por ordem, lançadas de uma vez. São construídas umas a seguir às outras num só branch e acabam num só pull request, com uma secção para cada Spec.

## Criar uma cadeia

- **A partir de um plano.** Numa missão, o agente pode apresentar vários Intents por ordem. **Construir o plano** aceita-os todos e começa pelo primeiro, nessa missão, consigo; os outros seguem como uma cadeia. **Deixá-lo construir sozinho** constrói-os todos num rail, e **Só guardar** deixa a cadeia pronta a lançar.
- **À mão.** Numa Spec guardada, escolha **Adicionar a uma cadeia…** e escolha uma **Cadeia** ou uma **Nova cadeia** com o seu nome.

As cadeias aparecem por cima dos [rails](1-live-or-alone.md#rails-list), cada uma como um cartão: as suas Specs por ordem, quantas estão terminadas e em que ponto está (**Guardada**, **A trabalhar**, **À espera das suas verificações**, **Precisa da sua resposta**, **Uma Spec parou**, **Em pausa** ou **Terminada**). Cada Spec mostra o seu lugar, como **2/3**, e a que está à espera diz **Espera por #12**. Uma Spec num rail mostra na sua linha o que a lista de rails mostra (em que ponto está o seu rail, a última linha do supervisor, o tempo e o gasto), e não volta a aparecer na lista por baixo.

No cartão pode **Renomear** a cadeia, **Subir** ou **Descer** uma Spec, **Tirar da cadeia** uma Spec, ou **Desfazer** a cadeia: as suas Specs ficam como estão, cada uma por si.

## Lançá-la

**Construir o plano…** abre uma só folha com quem constrói as suas Specs e as regras de cada Spec que ainda não começou. **Quem constrói as suas Specs** parte do agente da missão que planeou a cadeia (o seu fornecedor, modelo e esforço), ou do agente do projeto numa cadeia criada à mão; altere-o como faria numa missão. Não há limite para a cadeia inteira: cada Spec tem o seu. Depois:

- Cada Spec é construída sozinha por um agente novo que recebe só essa Spec, na sua própria conversa.
- A seguinte começa quando a anterior está entregue e as suas verificações passam (ou não tem nenhuma). Não espera que você a integre.
- Todas partilham a mesma cópia e o mesmo branch, por isso nada é reinstalado entre elas. Tudo o que uma Spec deixou sem commit é guardado à parte num branch próprio antes de a seguinte começar.
- Cada Spec passa pela sua própria porta: as suas provas, uma verificação de tudo e uma revisão do que alterou.
- Um só computador constrói a cadeia inteira. Num projeto de um perfil na nuvem, [escolhe qual](../cloud/3-ask-another-computer.md#where).

Uma cadeia mantém a sua ordem. Iniciar a sua primeira Spec individualmente, em direto ou num rail, põe também a cadeia em marcha: as Specs seguintes vêm depois, no mesmo branch. Uma Spec posterior diz depois de qual vem, em vez de oferecer o início, e, com a cadeia em marcha, é a cadeia que inicia cada Spec.

## Quando algo se mete no caminho

- **Uma Spec para**: as que estão atrás dela esperam; uma cadeia nunca salta nenhuma. Retome-a ou relance-a; quando for entregue, a cadeia continua sozinha. Se a descartar, o seu trabalho é guardado à parte no seu próprio branch; a cadeia continua de onde estava.
- **Precisa da sua resposta**: a Spec seguinte ainda é um Intent, porque disse que sim ao plano antes de responder ao que ela pergunta. Responda no cartão dela e a cadeia continua.
- **Uma Spec para**: as que estão atrás dela esperam; uma cadeia nunca salta nenhuma. Retome-a ou relance-a; quando for entregue, a cadeia continua sozinha. Se a descartar, o seu trabalho é guardado à parte no seu próprio branch; a cadeia continua de onde estava.
- **Uma Spec espera** por algo que volta, como a ligação: a cadeia diz **Em pausa** e [porquê](1-live-or-alone.md#waits), e continua com ela sozinha.
- **Pausar** impede que comecem Specs novas. A que já está a trabalhar continua. **Lançar de novo** retoma a cadeia.
- Escrever na conversa da Spec que está a ser construída passa-a para em direto, como sempre; a cadeia espera por ela.

## Integrá-la

A missão onde o plano foi definido diz como ele vai e quando termina: por cima da caixa de mensagem, com o que falta integrar. Também aparece nas [Pendências](../getting-started/7-the-inbox.md), uma vez.

Quando todas as Specs tiverem terminado, o cartão oferece **Integrar** para o pull request que partilham, ou para o seu branch quando o repositório não tem remoto, tal como o painel de cada uma das suas Specs: veja [a integração](3-verification-review-and-delivery.md#merging). Até lá, uma Spec entregue da cadeia diz que é integrada com a sua cadeia. Uma vez integrado, todas as suas Specs fecham-se.

Se o pull request da cadeia for fechado sem ser integrado, a cadeia para (**Parada · Pull request fechado**): **Relançar a cadeia** volta a construir as suas Specs, por ordem, num novo pull request, e **Descartar a cadeia** abandona-a e passa-a para **Arquivados**.
