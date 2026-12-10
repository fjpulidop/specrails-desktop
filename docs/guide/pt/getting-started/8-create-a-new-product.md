# Criar um produto novo

Quando tem uma ideia mas ainda não tem código, o Project Builder transforma-a num plano, num repositório novo e num primeiro conjunto de specs prontas a construir.

## Descrever a ideia

1. Escolha **Adicionar projeto** na barra lateral e depois **Novo projeto**.
2. Escolha a IA e escreva uma ou duas frases sobre a sua app. Se preferir não decidir, escolha **Surpreenda-me**: o Builder propõe tudo e você aprova ou altera.
3. Responda às perguntas curtas do Builder.

Nesta fase, o Builder só conversa e planeia. Funciona com IAs que podem correr num modo só de leitura, por isso algumas podem não estar disponíveis.

Pode sair a qualquer momento. O seu plano fica guardado: da próxima vez que abrir o Builder, retome-o em **Continue de onde parou**.

## Aprovar o blueprint

O painel **Blueprint** vai-se preenchendo à medida que conversa: o produto, o fluxo principal, a plataforma, a stack, os marcos e as suposições. Na Missão, ocupa o lugar do painel lateral; se não o vir, mostre a barra lateral direita com o botão da barra de título ou com **Option+Cmd+B** (**Ctrl+Alt+B**).

Quando tudo estiver decidido, escolha **Aprovar e gerar specs** ou escreva o que quer mudar. O Builder escreve de 5 a 10 specs para o primeiro marco e verifica a sua qualidade. Clique numa spec no painel para a ler por inteiro.

**Pronto para criar as specs?** mostra o que falta. Se a verificação encontrar problemas, escolha **Pedir ao Construtor para corrigir**.

## Criar o projeto

Escolha **Criar specs**. Enquanto não confirmar o formulário seguinte, nada é escrito no disco:

- **Nome do projeto** e **Local**: uma pasta nova ou uma pasta vazia.
- **Fornecedores de IA**: os que o projeto pode usar.
- **Criar repositório privado no GitHub**: opcional. Aparece quando a CLI do GitHub está instalada e exige que tenha sessão iniciada nela.

**Criar projeto** cria a pasta e o respetivo repositório Git, adiciona o projeto ao Specrails e coloca as specs no seu backlog com a etiqueta **M1**.

## Lançar o primeiro marco

Escolha **Lançar o Marco 1** ou **Abrir o projeto** para ver primeiro. Para o lançar mais tarde, abra **Blueprint** na barra lateral direita do projeto, onde também pode escolher a IA que o executa.

As specs correm uma de cada vez, cada uma no seu rail, pela ordem em que dependem umas das outras. **Quando uma spec fica totalmente construída, o Specrails integra-a sozinho no seu branch de integração local**, para que a seguinte se construa sobre ela. **Continuar automaticamente** decide o que acontece depois:

- **Ligado**: a spec seguinte começa sozinha.
- **Desligado**: o Specrails pára depois de cada uma e espera por **Lançar o próximo rail**.

Um marco fica em pausa se uma spec falhar ou não puder ser integrada. Aparece então nas [pendências](7-search-inbox-and-live-board.md#inbox) com **Retomar**. **Cancelar cadeia** deixa de lançar mais specs; o que já está a correr continua.

Para rever cada alteração antes de ser integrada, lance você mesmo as specs a partir do Quadro. Veja [rails e jobs](../pipeline/1-rails-and-jobs.md).

## Planear os marcos seguintes

O **Blueprint** mostra o progresso de cada marco. Para o seguinte planeado, escolha **Gerar M2**. O Builder lê o código que tem agora e propõe as respetivas specs. Ajuste-as conversando e depois adicione-as ao backlog com o botão **Confirmar … specs como M2**.

Isto só funciona em projetos criados com o Builder. Para código que já tem, [adicione um projeto existente](4-adding-your-first-project.md).
