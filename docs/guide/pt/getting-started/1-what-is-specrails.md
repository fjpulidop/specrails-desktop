# O que é o Specrails

O Specrails transforma o que quer numa alteração que pode verificar. Conversa com um agente numa **missão** até o que quer ficar claro, guarda-o como uma **Spec**, e um agente constrói-a na sua própria cópia do seu código até a entregar como um pull request.

## O caminho de uma alteração

1. **Conversar.** Abra uma missão e diga o que quer. O agente lê o seu projeto e pergunta o que precisa de saber. Veja [a sua primeira missão](../missions/1-first-mission.md).
2. **Definir.** O agente escreve-o como um **Intent**: o que será verdade quando estiver pronto e como se comprova cada coisa. Você responde ao que só a si cabe decidir e diz que sim uma só vez: torna-se uma **Spec**. Veja [do Intent à Spec](../missions/2-from-intent-to-spec.md).
3. **Construir.** Um agente constrói a Spec no seu próprio branch, no seu próprio checkout: **em direto**, consigo na conversa, ou **sozinho, num rail**, dentro das regras que definir. Veja [em direto ou sozinho](../building/1-live-or-alone.md).
4. **Entregar.** O agente prova cada critério, o Specrails executa as verificações do projeto, outro agente revê a alteração e o trabalho é entregue como um pull request em rascunho. Veja [verificação, revisão e entrega](../building/3-verification-review-and-delivery.md).
5. **Decidir.** Integra o pull request, ou fecha ou descarta a Spec. O que espera por si aparece nas [Pendências](7-the-inbox.md).

O agente trabalha no seu próprio checkout, nunca na pasta do seu projeto, e nada chega ao seu branch principal a menos que o integre.

## O que corre onde

O Specrails é uma só app. Funciona através de uma CLI de programação que instala e onde inicia sessão (Claude Code, Codex, Gemini ou Kimi) ou através de um motor local que liga. O seu motor, o **Specrails Core**, vem incluído: nunca o instala nem o adiciona aos seus repositórios. **Definições ▸ Atualizações ▸ Specrails Core** mostra a versão em uso. Veja as [atualizações](../settings/5-updates.md).

Os seus projetos, missões e Specs ficam guardados no seu computador. As chamadas aos modelos vão para o fornecedor que escolher e podem custar dinheiro. Veja [onde ficam os seus dados](../settings/4-where-your-data-lives.md).

Se trabalha em mais de um computador, um [perfil na nuvem](../cloud/1-profiles.md) mantém em dia em todos eles os projetos que escolher, cifrados, e mostra-lhos no telemóvel.

Continue com a [instalação](2-installing-and-first-run.md).
