# A sua primeira missão

Uma missão é uma conversa com um agente sobre o seu projeto. Diga o que quer; o agente lê o projeto, define-o consigo como uma Spec e constrói-o.

## Começar uma

Escolha **Nova missão**, ou **Nova Spec** no Quadro: ambos abrem uma conversa no projeto. Antes de enviar, confirme:

- **O projeto** em que o agente trabalha.
- **O agente**: Claude, Codex, Gemini, Kimi ou um [motor local](../integrations/1-ai-providers.md), com o seu modelo e o seu esforço. Cada missão guarda os seus; pode mudá-los a qualquer momento, e `/model` e `/effort` fazem-no a partir da caixa de mensagem.

## Dar ao agente um briefing útil

Descreva o resultado, não a solução. Por exemplo: «Os utilizadores que esquecem a palavra-passe não conseguem voltar a entrar. Quero que o resolvam sozinhos, sem terem de nos escrever.» Mencione os limites, o comportamento existente e como vai avaliar o resultado.

Na caixa de mensagem:

- **@** refere um ficheiro ou uma Spec; `@spec:` e `@file:` restringem a lista. Se o projeto tiver vários repositórios, confirme o nome do repositório quando houver ficheiros com o mesmo nome.
- **/** mostra os comandos: `/model`, `/effort`, `/plan`, `/compact` (ou `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` e `/help`.
- **+** anexa ficheiros ou uma captura do navegador. Nunca anexe palavras-passe nem chaves.

## Da conversa à Spec

Enquanto define o que construir, o agente só lê: pode olhar para o seu código, mas não o pode alterar. Quando souber o suficiente, mostra-lhe um **Intent** num cartão: o que será verdade quando estiver pronto, o que lhe cabe decidir e o que fará se não disser nada. Você altera o que quiser e diz que sim uma só vez. Veja [do Intent à Spec](2-from-intent-to-spec.md).

O seu sim guarda-o como Spec e manda construí-la. **Construir agora** fá-lo nesta mesma conversa, consigo; **Deixá-lo construir sozinho** põe-na num rail, e você continua aqui com outra coisa. Veja [em direto ou sozinho](../building/1-live-or-alone.md).

## Enquanto o agente trabalha

Numa missão de um projeto, uma mensagem enviada enquanto o agente trabalha chega-lhe no próximo passo. Para deixar uma para o turno seguinte, comece-a com `/queue`. **Esc** interrompe o turno. Veja [fila e orientação](3-steering-and-receipts.md).

**Plano** mostra a lista de tarefas do agente à medida que avança. O que o agente escreve aparece à medida que o escreve, e o que faz entre dois textos ocupa uma única linha que pode abrir.

A seguir: [do Intent à Spec](2-from-intent-to-spec.md).
