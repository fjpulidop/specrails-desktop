# A companion móvel {#mobile-companion}

O Specrails Companion é a app para telemóvel e tablet do seu Specrails Desktop. Com ela decide entregas, responde ao que precisa de si, acompanha e orienta missões enquanto o agente escreve, recupera execuções e inicia o trabalho seguinte. É um comando para o seu próprio Desktop: o trabalho continua a correr no seu computador.

## Antes de começar

- **Use o Specrails Desktop mais recente.** A app precisa de um Desktop recente. Com um mais antigo, mostra **Atualiza o Specrails Desktop**: atualize o Desktop (**Definições ▸ Atualizações**) e volte a verificar.
- **Abra a app.** No telemóvel, vá a specrails.dev/companion-app e adicione-a ao ecrã principal.
- **Só quer espreitar?** Abra a demo. Tem dados de exemplo e todos os ecrãs, mas as suas ações apenas respondem que a demo é só para ver.

## Emparelhar o telemóvel

O emparelhamento usa dois códigos QR, por isso não escreve nada:

1. No Desktop, abra **Definições ▸ Móvel**, ative o acesso e escolha **Emparelhar companion web**. Aparece um código QR.
2. Na app, escolha **Ligar ao Desktop** e leia-o.
3. O telemóvel mostra um segundo código QR. Aponte-o à câmara do Mac e o Desktop confirma o emparelhamento.

Pode emparelhar um telemóvel com vários Desktops, como o Mac do trabalho e o de casa. Na app, **Definições ▸ Desktops emparelhados** lista-os, e o título do Início alterna entre eles.

## Orientar-se na app

- **O menu.** Toque no botão redondo no canto superior esquerdo, ou deslize para a direita no primeiro ecrã. Tem **Precisa de si**, os seus **Projetos**, as missões **Recentes** e **Ver tudo**. Em baixo estão **Definições**, **Procurar** e **Nova missão**.
- **Procurar.** **Procurar**, no menu, encontra missões (títulos e mensagens), specs, execuções, ficheiros e projetos, agrupados por tipo.
- **Para trás e para a frente.** Deslize para a direita para voltar atrás e para a esquerda para avançar, como num navegador. Enquanto desliza, o ecrã para onde vai aparece por baixo.
- **Início.** **Em que vamos trabalhar?** Escolha por baixo um projeto e um modelo, descreva a missão e envie. Por cima, o cartão **Precisa de si** lista as decisões à sua espera: perguntas dos agentes e revisões prontas.

## O que pode fazer a partir do telemóvel

### Início

**Depois de o Desktop reiniciar.** Se o Desktop reiniciou com trabalho a correr, um cartão diz o que foi interrompido. **Retomar missões** mostra primeiro o custo; **Fechar** deixa-as como estão. Uma execução interrompida abre no seu próprio ecrã.

### Missões

Numa missão pode:

- ver a resposta enquanto o agente a escreve;
- enviar uma mensagem enquanto ele trabalha: fica em **Em fila para o próximo turno**, onde a pode editar, **Orientar agora** ou remover;
- anexar uma foto ou um ficheiro com **+**;
- decidir os seus cartões: criar a spec, atribuí-la, construí-la no Intent ou num rail, ou corrigir a CI do PR;
- ver as apps que o agente iniciou, com o endereço para as abrir na sua rede;
- continuar depois de um limite de uso, ou pausar ou passar o seu Intent.

Por baixo de cada resposta do agente tem **Copiar** e **Ramificar a partir daqui**. Uma ramificação é uma missão nova com a conversa até esse ponto. Abre logo, e uma linha **Criada a partir de**, onde termina o histórico copiado, liga à original. O menu **…** da missão tem **Ramificar numa nova missão**, **Renomear**, **Adicionar às favoritas**, **Arquivar** e **Mover para o lixo** (com **Anular**). As favoritas são as mesmas que o Desktop mostra.

### Quadro e rails

A barra no fundo de uma missão alterna entre o chat, **Quadro** e **Estatísticas**. **Quadro** tem dois separadores, **Specs** e **Rails**.

- **Specs.** Crie specs (rápida, exploração ou escrita), edite-as, anexe uma foto, mova-as para um rail ou elimine-as. Uma spec mostra o texto completo e os critérios de aceitação.
- **Notas para o próximo lançamento.** Numa spec, **Adicionar nota** diz ao agente o que mudar da próxima vez que essa spec correr. Pode pôr uma nota de lado e **Usar de novo** mais tarde.
- **Rails.** Cada rail mostra o seu loop, motor e specs, com **Iniciar** e Cancelar. Quando há dois ou mais prontos, **Lançar os N rails** inicia-os juntos. Primeiro vê a previsão de custo do Desktop.

### Execuções

Uma execução abre com o seu resultado: onde parou e porquê. Por baixo estão as formas de a recuperar que o Desktop propõe, e a recomendada vem primeiro, com o que vai fazer. Por exemplo:

- **Continuar** retoma a partir do passo que falhou com a mesma spec.
- **Continuar com uma instrução** faz o mesmo, com as suas palavras para o agente.
- **Continuar para a revisão** envia já o trabalho para revisão.
- **Começar de novo** volta a executá-la desde o início.
- Se o fornecedor atingiu o limite de uso, pode continuar com outro fornecedor.

Enquanto uma execução corre, **Dizer ao agente** envia-lhe uma nota. Ele lê-a no turno seguinte, sem parar a execução. Também a pode pausar e retomar. Por baixo estão o custo, a duração, o modelo e os passos, com um **Resumo** e o **Log** completo.

### O que precisa de si e as entregas

- **Precisa de si** agrupa por projeto tudo o que está à sua espera. A partir de uma linha pode responder a uma pergunta, rever alterações, criar um pull request em rascunho, aprovar ou rejeitar. Pode adiar uma linha ou marcá-la como feita; o Desktop vê o mesmo. **Ver opções** lista tudo o que o Desktop oferece para essa linha.
- **A revisão de uma entrega** mostra o que mudou, como foi verificado, o que ver, a pré-visualização do merge, a CI e o diff de cada ficheiro alterado. Depois cria o pull request, faz merge, pede alterações com uma nota, corrige a CI ou descarta.

### Opções do projeto

O menu **…** de um projeto abre **Entregas**, **Execuções** (o histórico), as definições do projeto, **Código** (os ficheiros do projeto) e **Lixo**. O **Lixo** guarda as missões e specs eliminadas; **Restaurar** recupera uma. Apagar de vez faz-se no Desktop. No mesmo menu pode pausar ou retomar a fila do projeto.

**Estatísticas** mostra o gasto em IA e a sua tendência, as execuções, os tokens, a média por execução e a taxa de falhas, para 7, 30 ou 90 dias e por fornecedor.

### Tablets

Num ecrã largo, as missões mostram a lista ao lado da conversa, e duas missões lado a lado. As entregas mostram os ficheiros ao lado do diff aberto. Com teclado, **⌘↵** envia, **Esc** volta atrás e **⌘1–3** muda de secção.

## Permissões

O telemóvel segue as mesmas regras que o servidor MCP do Desktop. **Definições ▸ MCP** no Desktop decide o que pode fazer: fazer alterações, gastar dinheiro em execuções de IA ou dar passos que não se podem anular. Uma ação desativada indica-o no telemóvel.

Um passo que gasta dinheiro mostra primeiro o custo. Um passo que não se pode anular mostra exatamente o que vai fazer e espera pelo seu **Sim**.

Em **Definições ▸ Móvel** no Desktop, pode limitar um dispositivo emparelhado a alguns projetos. Esse dispositivo mantém as specs, os rails, as execuções, o que precisa de si e as entregas desses projetos. As missões precisam de acesso a todos os projetos.

## Longe do seu Wi-Fi

O telemóvel fala diretamente com o seu Mac, por uma ligação cifrada; nada passa por um serviço na nuvem. Na mesma rede Wi-Fi, funciona sem mais.

Fora de casa, ponha os dois dispositivos na mesma rede privada, por exemplo com o **Tailscale**: instale-o no Mac e no telemóvel e inicie sessão com a mesma conta. A app chega então ao seu Mac como se estivesse em casa.

## Se algo não funcionar

- **Não emparelha ou não volta a ligar.** Verifique se os dois dispositivos estão na mesma Wi-Fi ou na mesma rede privada, e se a rede não isola os dispositivos uns dos outros. Confirme que o Desktop está aberto e que **Definições ▸ Móvel** mostra o acesso ativado. Depois volte a abrir o ecrã de emparelhamento para obter um QR novo.
- **Aparece Atualiza o Specrails Desktop.** Atualize o Desktop no seu computador e volte a verificar.
- **Uma ação diz que está desativada.** Ative-a em **Definições ▸ MCP** no Desktop.
- **Falta um projeto.** O dispositivo pode estar limitado a alguns projetos em **Definições ▸ Móvel** no Desktop.

## Bom saber

- **Apenas notificações locais.** Com a app aberta, o telemóvel avisa quando um rail ou loop termina e quando algo precisa de si. Fechada, não recebe nada.
- **Mantenha o Desktop a correr.** A app fala com um Desktop em execução. Se o Mac adormecer ou o Desktop fechar, as atualizações em direto pausam até ele voltar.
- **Nada corre no telemóvel.** Os repositórios, as sessões dos fornecedores e as execuções ficam no seu computador.
