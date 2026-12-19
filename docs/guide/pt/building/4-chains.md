# Cadeias

Uma cadeia são várias Specs guardadas, por ordem, lançadas de uma vez. São construídas umas a seguir às outras num só ramo e acabam num só pull request, com uma secção para cada Spec.

## Criar uma cadeia

- **A partir de um plano.** Numa missão, o agente pode apresentar vários Intents por ordem. Quando estiverem todos guardados, o plano está pronto para ser lançado como uma cadeia.
- **À mão.** Numa Spec guardada, escolha **Adicionar a uma cadeia…** e escolha uma **Cadeia** ou uma **Nova cadeia** com o seu nome.

As cadeias aparecem por cima dos [rails](1-live-or-alone.md#rails-list), cada uma como um cartão: as suas Specs por ordem, quantas estão terminadas e em que ponto está (**Pronta a lançar**, **A trabalhar**, **À espera das suas verificações**, **Uma Spec parou**, **Em pausa** ou **Terminada**). Cada Spec mostra o seu lugar, como **2/3**, e a que está à espera diz **Espera por #12**.

No cartão pode **Mudar o nome** da cadeia, **Subir** ou **Descer** uma Spec, **Tirar da cadeia** uma Spec, ou **Desfazer** a cadeia: as suas Specs ficam como estão, cada uma por si.

## Lançá-la

**Lançar…** abre uma só folha com as regras de cada Spec que ainda não começou. Não há limite para a cadeia inteira: cada Spec tem o seu. Depois:

- Cada Spec é construída sozinha por um agente novo que recebe só essa Spec, na sua própria conversa.
- A seguinte começa quando a anterior está entregue e as suas verificações passam (ou não tem nenhuma). Não espera que você a integre.
- Todas partilham o mesmo checkout e o mesmo ramo, por isso nada é reinstalado entre elas. Tudo o que uma Spec deixou sem commit é guardado à parte num ramo próprio antes de a seguinte começar.
- Cada Spec passa pela sua própria porta: as suas provas, uma verificação de tudo e uma revisão do que alterou.

## Quando algo se mete no caminho

- **Uma Spec para**: as que estão atrás dela esperam; uma cadeia nunca salta nenhuma. Retome-a ou relance-a; quando for entregue, a cadeia continua sozinha. Se a descartar, o seu trabalho é guardado à parte no seu próprio ramo; a cadeia continua de onde estava.
- **Pausar** impede que comecem Specs novas. A que já está a trabalhar continua. **Lançar de novo** retoma a cadeia.
- Escrever na conversa da Spec que está a ser construída passa-a para em direto, como sempre; a cadeia espera por ela.

As Specs da cadeia fecham-se sozinhas quando o seu pull request é integrado.
