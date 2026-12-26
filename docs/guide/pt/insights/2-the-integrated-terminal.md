# Usar o terminal do projeto {#integrated-terminal}

O terminal integrado dá-lhe uma shell sua, ao lado das suas missões e do seu quadro.

## Abri-lo

Fora de uma missão, prima **Cmd+J** (**Ctrl+J** no Windows e no Linux) ou use o botão na extremidade direita da barra de estado. Pode ter até dez sessões por projeto, cada uma no seu separador, que pode renomear. Estas sessões começam na pasta do projeto, com o perfil da sua shell, e continuam a correr quando oculta o painel, muda de separador ou muda de projeto; só fechar uma sessão a termina. O estado do painel é memorizado por projeto e **Cmd+F** pesquisa o histórico do terminal.

Dentro de uma missão, o terminal é um separador da missão e não um painel inferior, e a barra de estado não tem o respetivo botão. Use o botão do terminal na barra de título da missão, ou **Cmd+J** (**Ctrl+J**) para alternar entre o terminal e a conversa. **+** abre outro, um duplo clique num separador muda-lhe o nome e fechá-lo termina a sessão. Enquanto a missão constrói uma Spec, os terminais novos começam na cópia dessa Spec; caso contrário, na pasta do projeto. Os separadores de uma missão não são repostos depois de sair da app. O botão **▶** de um comando numa resposta executa-o ali mesmo e mostra a saída numa caixa por baixo, onde pode pará-lo ou abri-lo num separador de terminal.

Os comandos de uma missão são executados num mesmo terminal, o que **Cmd+J** abre: a variável ou a pasta que um deles define está lá para o seguinte, e para o que escrever. Enquanto um continua, como um servidor, o seguinte é executado noutro terminal, que começa na mesma pasta e com as mesmas variáveis de ambiente. Parar um comando pede-lhe que termine, como **Ctrl+C**; prima outra vez para forçar a paragem. Em ambos os casos o terminal fica. Se o fechar, o comando seguinte começa num limpo.

## Confirmar o diretório

Verifique o projeto, o repositório e o diretório atual selecionados antes de executar um comando. Num projeto com vários repositórios, caminhos relativos parecidos podem apontar para código diferente. Um terminal aberto fora de uma missão não acompanha a cópia de uma Spec: para ver o que um agente está a construir, faça `cd` para essa cópia.

Use os comandos de desenvolvimento e de verificação documentados no projeto. Mantenha visíveis os serviços de longa duração e pare o processo que iniciou quando já não for preciso.

## Observar os serviços do agente

Para um servidor iniciado por um agente, abra [Processos](4-background-processes.md). Essa vista guarda logs limitados e a identidade do processo, mesmo depois de o indicador ao vivo desaparecer.

A saída do terminal e os logs dos processos podem conter dados da aplicação ou segredos. Reveja-os antes de os copiar ou anexar a outro serviço.
