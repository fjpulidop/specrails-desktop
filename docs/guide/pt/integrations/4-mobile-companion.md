# O companion móvel {#mobile-companion}

O Specrails Companion é a app de telemóvel e tablet do seu Specrails Desktop. Com ela decide entregas, responde ao que precisa de si, acompanha e orienta missões enquanto o agente escreve, recupera execuções e inicia o trabalho seguinte. É um comando para o seu próprio Desktop: o trabalho continua a correr no seu computador.

## Antes de começar

- **Use o Specrails Desktop mais recente.** A app precisa de um Desktop recente. Com um mais antigo, mostra **Atualiza o Specrails Desktop**: atualize o Desktop (**Definições ▸ Atualizações**) e volte a verificar.
- **Abra a app.** No telemóvel, vá a specrails.dev/companion-app e adicione-a ao ecrã principal.
- **Só quer espreitar?** Abra a demo. Tem dados de exemplo e todos os ecrãs, mas as ações apenas respondem que a demo é só para ver.

## Emparelhar o telemóvel

O emparelhamento usa dois códigos QR, por isso não escreve nada:

1. No Desktop, escolha **Companion** na barra de título (abre **Definições ▸ Móvel**). **Ligue** o acesso móvel e escolha **Emparelhar companion web**. Aparece um código QR.
2. Na app do telemóvel, escolha **Ligar ao Desktop** e leia-o. O telemóvel mostra então um código QR próprio.
3. No Desktop, prima **Ler código do telemóvel** e aponte o telemóvel à câmara do computador. O Desktop mostra **✓ Emparelhado**.

Se uma câmara não funcionar, emparelhe com um código. No Desktop escolha **Emparelhar com um código**: aparece um código de 8 caracteres, válido três minutos e uma só vez. No telemóvel escolha **Ligar com um código** e escreva-o. Os dois ecrãs mostram então o mesmo número de 4 algarismos: confirme que coincidem e prima **Emparelhar** no Desktop. Se o número no Desktop não for o que o telemóvel mostra, prima **Recusar**. No Windows, permita o Specrails em redes privadas se a firewall perguntar.

Pode emparelhar um telemóvel com vários Desktops, como um Mac do trabalho e outro de casa. **Definições ▸ Desktops emparelhados**, na app, lista-os, e o título do Início alterna entre eles.

## Orientar-se na app

- **O menu.** Toque no botão redondo no canto superior esquerdo ou deslize para a direita no primeiro ecrã. Tem **Precisa de si**, os seus **Projetos**, as missões **Recentes** e **Ver tudo**. Em baixo estão **Definições**, **Procurar** e **Nova missão**.
- **Procurar.** **Procurar**, no menu, encontra missões (títulos e mensagens), specs, execuções, ficheiros e projetos, agrupados por tipo.
- **Para trás e para a frente.** Deslize para a direita para voltar e para a esquerda para avançar, como num browser. O ecrã para onde vai aparece por baixo enquanto desliza.
- **Início.** **Em que vamos trabalhar?** Escolha um projeto e, por baixo, um modelo, descreva a missão e envie. Por cima, o cartão **Precisa de si** lista as decisões à sua espera: perguntas dos agentes e revisões prontas.

## O que pode fazer a partir do telemóvel

### Início

**Depois de o Desktop reiniciar.** Se o Desktop reiniciou com trabalho a correr, um cartão diz o que foi interrompido. **Retomar missões** mostra primeiro o custo; **Fechar** deixa-as como estão. Uma execução interrompida abre no seu próprio ecrã.

### Missões

Numa missão pode:

- ver a resposta enquanto o agente a escreve, e o que está a fazer entretanto: por cima da caixa de mensagem, uma pílula diz o passo atual e outras abrem o plano e os agentes, se os tiver;
- enviar uma mensagem enquanto ele trabalha: fica em **Em fila para o próximo turno**, onde a pode editar, **Orientar agora** ou remover. Sem ligação, segue sozinha quando a ligação voltar;
- anexar uma foto ou um ficheiro com **+**;
- decidir os respetivos cartões: criar a spec, atribuí-la, construí-la no Intent ou num rail, corrigir a CI do PR, voltar a lançar uma execução falhada ou decidir ali mesmo a entrega (integrar, publicar o PR, pedir alterações ou descartar);
- ver as apps que o agente iniciou, com o endereço para as abrir na sua rede;
- continuar depois de um limite de utilização, ou pausar o Intent ou passá-lo a um rail.

Por baixo de cada resposta do agente tem **Copiar** e **Ramificar a partir daqui**. Uma ramificação é uma missão nova com a conversa até esse ponto. Abre logo, e uma linha **Criada a partir de**, onde termina o histórico copiado, liga à original. O menu **…** da missão tem **Ramificar numa nova missão**, **Renomear**, **Adicionar às favoritas**, **Arquivar** e **Mover para o lixo** (com **Anular**). As favoritas são as mesmas que o Desktop mostra.

### Quadro e rails

A barra no fundo de uma missão alterna entre o chat, o **Quadro** e as **Estatísticas**. O **Quadro** tem dois separadores, **Specs** e **Rails**.

- **Specs.** Crie specs (rápidas, de exploração ou escritas), edite-as, anexe uma foto, mova-as para um rail ou elimine-as. Uma spec mostra o texto completo e os critérios de aceitação.
- **Notas para o próximo lançamento.** Numa spec, **Adicionar nota** diz ao agente o que mudar da próxima vez que essa spec correr. Pode pôr uma nota de lado e **Usar de novo** mais tarde.
- **Rails.** Cada rail mostra o seu loop, motor e specs, com **Iniciar** e Cancelar. Quando há dois ou mais prontos, **Lançar todos os rails** inicia-os em conjunto. Primeiro vê a previsão de custo do Desktop.

### Execuções

Uma execução abre com o seu resultado: onde parou e porquê. Por baixo estão as formas de a recuperar que o próprio Desktop oferece, e a recomendada vem primeiro, com o que vai fazer. Por exemplo:

- **Continuar** retoma a partir do passo que falhou, com a mesma spec.
- **Continuar com uma instrução** faz o mesmo, com as suas palavras para o agente.
- **Continuar para a revisão** envia já o trabalho para revisão.
- **Começar de novo** volta a executá-la desde o início.
- Se o fornecedor atingiu o limite de utilização, pode continuar com outro fornecedor.

Enquanto uma execução está ativa, **Dizer ao agente** envia-lhe uma nota. Ele lê-a no turno seguinte, sem parar a execução. Também a pode pausar e retomar. Mais abaixo estão o custo, a duração, o modelo e os passos, com um **Resumo** e o **Log** completo.

### Precisa de si e entregas

- **Precisa de si** agrupa por projeto tudo o que está à sua espera. A partir de uma linha pode responder a uma pergunta, rever alterações, criar um pull request em rascunho, aprovar ou rejeitar. Pode adiar uma linha ou marcá-la como feita; o Desktop vê o mesmo. **Ver opções** lista tudo o que o Desktop oferece para essa linha.
- **A revisão de uma entrega** mostra o que mudou, como foi verificado, o que ver, a pré-visualização do merge, a CI e o diff de cada ficheiro alterado. Depois cria o pull request, faz merge, pede alterações com uma nota, corrige a CI ou descarta.

### Opções do projeto

O menu **…** de um projeto abre **Entregas**, **Execuções** (o seu histórico), as definições do projeto, **Código** (os ficheiros do projeto) e **Lixo**. O **Lixo** guarda as missões e specs eliminadas; **Restaurar** recupera uma. Apagar de vez faz-se no Desktop. No mesmo menu pode pausar ou retomar a fila do projeto.

As **Estatísticas** mostram o gasto em IA e a sua tendência, as execuções, os tokens, a média por execução e a taxa de falhas, para 7, 30 ou 90 dias e por fornecedor.

### Tablets

Num ecrã largo, as missões mostram a lista ao lado da conversa, e duas missões lado a lado. As entregas mostram os ficheiros ao lado do diff aberto. Com um teclado, **⌘↵** envia, **Esc** volta atrás e **⌘1–3** muda de secção.

### Claro ou escuro

**Definições ▸ Aparência ▸ Tema**, na app, tem **Sistema**, **Claro** e **Escuro**.

## Permissões

O telemóvel segue as mesmas regras que o [servidor MCP](5-mcp-server.md) do Desktop. **Definições ▸ MCP**, no Desktop, decide o que pode fazer: fazer alterações, gastar dinheiro em execuções de IA ou dar passos que não se podem desfazer. Uma ação desativada diz-o no telemóvel.

Um passo que gasta dinheiro mostra primeiro o custo. Um passo que não se pode desfazer mostra exatamente o que vai fazer e espera pelo seu **Sim**.

Em **Definições ▸ Móvel**, no Desktop, pode limitar um dispositivo emparelhado a alguns projetos. Esse dispositivo mantém as specs, os rails, as execuções, o que precisa de si e as entregas desses projetos. As missões precisam de acesso a todos os projetos.

## Longe do seu Wi-Fi

O telemóvel fala diretamente com o seu computador, por uma ligação cifrada. As suas missões, specs e código nunca passam por um servidor nosso.

Só a religação usa um: quando a app volta a abrir, o telemóvel e o Desktop encontram-se através de uma pequena caixa de correio em specrails.dev. Transporta os dados da ligação (endereços de rede e identificadores dos dispositivos), que expiram ao fim de 60 segundos, e nada sobre os seus projetos.

Na mesma rede Wi-Fi, funciona sem mais. Fora de casa, ponha os dois dispositivos na mesma rede privada, por exemplo com o **Tailscale**: instale-o no computador e no telemóvel e inicie sessão com a mesma conta.

## Se algo não funcionar

- **Não emparelha ou não volta a ligar.** Verifique se os dois dispositivos estão na mesma Wi-Fi ou na mesma rede privada e se a rede não isola os dispositivos uns dos outros. Confirme que o Desktop está aberto e que **Definições ▸ Móvel** mostra o acesso ligado. Depois volte a abrir o ecrã de emparelhamento para obter um QR novo.
- **Aparece Atualiza o Specrails Desktop.** Atualize o Desktop no computador e volte a verificar.
- **Uma ação diz que está desativada.** Ative-a em **Definições ▸ MCP** no Desktop.
- **Falta um projeto.** O dispositivo pode estar limitado a alguns projetos em **Definições ▸ Móvel** no Desktop.

## Bom saber

- **Apenas notificações locais.** Com a app aberta, o telemóvel avisa-o quando um rail ou loop termina e quando algo precisa de si. Fechada, não recebe nada.
- **Mantenha o Desktop a correr.** A app fala com um Desktop em execução. Se o computador adormecer ou o Desktop fechar, as atualizações em direto param até ele voltar. [Manter o computador ativo](../insights/4-background-processes.md) evita-o.
- **Nada corre no telemóvel.** Os repositórios, as sessões dos fornecedores e as execuções ficam no seu computador.
