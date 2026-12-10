# Usar o terminal do projeto {#integrated-terminal}

O terminal integrado dá-lhe uma shell sua, ao lado das suas missões e do seu quadro.

## Abri-lo

Prima **Cmd+J** (**Ctrl+J** no Windows e no Linux) ou use o botão na extremidade direita da barra de estado. Pode ter até dez sessões por projeto, cada uma no seu separador, que pode renomear. Começam na pasta do projeto, com o perfil da sua shell, e continuam a correr quando oculta o painel, muda de separador ou muda de projeto; só fechar uma sessão a termina. O estado do painel é memorizado por projeto e **Cmd+F** pesquisa o histórico do terminal.

## Confirmar o diretório

Verifique o projeto, o repositório e o diretório atual selecionados antes de executar um comando. Num projeto com vários repositórios, caminhos relativos parecidos podem apontar para código diferente. Um separador de terminal não acompanha automaticamente um worktree de entrega nem outro repositório selecionado noutro sítio.

Use os comandos de desenvolvimento e de verificação documentados no projeto. Mantenha visíveis os serviços de longa duração e pare o processo que iniciou quando já não for preciso.

## Observar os serviços do agente

Para um servidor iniciado pelas ferramentas de segundo plano da missão, abra [Processos](4-background-processes.md). Essa vista guarda logs limitados e a identidade do processo, mesmo depois de o indicador ao vivo desaparecer.

A saída do terminal e os logs dos processos podem conter dados da aplicação ou segredos. Reveja-os antes de os copiar ou anexar a outro serviço.
