# O companion móvel {#mobile-companion}

O Specrails Companion é a app de telemóvel e tablet do seu Specrails Desktop. Com ela acompanha e orienta missões, define e guarda Specs, constrói-as em direto ou lança-as num rail, responde ao que precisa de si e vigia o seu gasto. É um comando para o seu próprio Desktop: o trabalho continua a correr no seu computador.

Esta página explica como emparelhá-la com um computador. Também pode [entrar através da nuvem](../cloud/4-phone-and-notices.md): não há nada para emparelhar, a app lê os seus projetos mesmo com todos os computadores desligados, e, mesmo fechada, avisa-o do que precisa de si.

## Antes de começar

- **Use o Specrails Desktop mais recente.** A app precisa de um Desktop recente. Com um mais antigo, mostra **Atualize o Specrails Desktop**: atualize o Desktop (**Definições ▸ Atualizações**) e volte a verificar.
- **Abra a app.** No telemóvel, vá a specrails.dev/companion-app e adicione-a ao ecrã principal.
- **Só quer espreitar?** Abra a demo. Tem dados de exemplo e todos os ecrãs, mas as ações apenas respondem que a demo é só para ver.

## Emparelhar o telemóvel

O emparelhamento usa dois códigos QR, por isso não escreve nada:

1. No Desktop, escolha **Companion** na barra de título (abre **Definições ▸ Móvel**). **Ligue** o acesso móvel e escolha **Emparelhar companion web**. Aparece um código QR.
2. Na app do telemóvel, escolha **Ligar ao Desktop** e leia-o. O telemóvel mostra então um código QR próprio.
3. No Desktop, prima **Ler código do telemóvel** e aponte o telemóvel à câmara do computador. O Desktop mostra **✓ Emparelhado**.

Se uma câmara não funcionar, emparelhe com um código. No Desktop escolha **Emparelhar com um código**: aparece um código de 8 caracteres, válido três minutos e uma só vez. No telemóvel escolha **Emparelhar com um código** e escreva-o. Os dois ecrãs mostram então o mesmo número de 4 algarismos: confirme que coincidem e prima **Emparelhar** no Desktop. Se o número no Desktop não for o que o telemóvel mostra, prima **Recusar**. No Windows, permita o Specrails em redes privadas se a firewall perguntar.

Pode emparelhar um telemóvel com vários Desktops, como um Mac do trabalho e outro de casa. **Definições ▸ Desktops emparelhados**, na app, lista-os: toque num para mudar para ele.

## Orientar-se na app

- **O menu.** Toque no botão redondo no canto superior esquerdo ou deslize para a direita no primeiro ecrã. Tem **Precisa de si**, os seus **Projetos**, as missões **Recentes** e **Ver tudo**. Em baixo estão **Definições**, **Pesquisar** e **Nova missão**.
- **Pesquisar.** **Pesquisar**, no menu, encontra missões (títulos e mensagens), Specs, ficheiros e projetos, agrupados por tipo.
- **Para trás e para a frente.** Deslize para a direita para voltar e para a esquerda para avançar, como num navegador. O ecrã para onde vai aparece por baixo enquanto desliza.
- **Início.** **Em que vamos trabalhar?** Escolha um projeto e, por baixo, um modelo, descreva a missão e envie. Por cima, o cartão **Precisa de si** lista o que está à sua espera.

## O que pode fazer a partir do telemóvel

### Missões

Numa missão pode:

- ver a resposta enquanto o agente a escreve, e o que está a fazer entretanto: por cima da caixa de mensagem, o primeiro botão é a Spec da missão (em que ponto está e o que falta), e outros abrem o seu plano e os seus agentes;
- enviar uma mensagem enquanto ele trabalha: fica em **Em fila para o próximo turno**, onde a pode editar, **Orientar agora** ou remover. Sem ligação, segue sozinha quando a ligação voltar;
- anexar uma foto ou um ficheiro com **+**;
- ver as apps que o agente iniciou, com o endereço para as abrir na sua rede.

Por baixo de cada resposta do agente tem **Copiar** e **Ramificar a partir daqui**. Uma ramificação é uma missão nova com a conversa até esse ponto. O menu **…** da missão tem **Ramificar numa nova missão**, **Renomear**, **Adicionar às favoritas**, **Arquivar** e **Mover para o lixo** (com **Anular**). As favoritas são as mesmas que o Desktop mostra.

### Uma Spec

O ecrã da Spec abre a partir do seu botão no chat, do quadro ou dos rails. Faz o mesmo que o painel da Spec no Desktop:

- **Enquanto é um Intent**: leia-o, responda ao que lhe cabe decidir, altere o que quiser e diga que sim uma só vez: **Construir agora**, **Deixá-lo construir sozinho** ou **Só guardar**. O texto que contenha um caminho do seu computador não pode ser editado no telemóvel: altere-o no Desktop.
- **Guardada**: construa-a agora, ou deixe o agente construí-la sozinho, dentro do limite dela.
- **Em construção**: cada critério com a sua prova, o que falta antes da entrega, a última verificação, a revisão, as decisões, as regras e o que o supervisor fez. Cada coisa que espera por si é um cartão com a sua decisão.
- **Entregue**: se o GitHub já aceita o seu pull request, fixo no fundo do ecrã enquanto percorre a Spec, com **Integrar**; quando o seu agente o pode corrigir, **Resolver conflitos**, **Corrigir verificações** ou **Atualizar**. Veja [a integração](../building/3-verification-review-and-delivery.md#merging).

As regras de **A máquina** e **O que só uma pessoa tem** são mostradas no telemóvel, mas alteradas no Desktop.

### Quadro, rails e cadeias

A barra no fundo de uma missão alterna entre o chat, o **Quadro** e as **Estatísticas**. No **Quadro**, cada cartão mostra o estado da sua Spec. **Rails** lista as Specs que o agente constrói sozinho, com o tempo e o gasto face ao seu limite, e o que esperam as que estão em pausa. As cadeias aparecem por cima: lance uma escolhendo quem constrói as suas Specs e um limite para todas elas, **Pausar**, **Lançar de novo** e, quando tiver terminado, **Integrar**. Ordenar, renomear e desfazer uma cadeia faz-se no Desktop.

### Precisa de si

**Precisa de si** agrupa por projeto tudo o que está à sua espera, como as [Pendências](../getting-started/7-the-inbox.md) do Desktop. Pode adiar uma linha ou marcá-la como feita; o Desktop vê o mesmo. Quando as Specs dos seus rails esperam que inicie sessão, a linha diz em que serviço e em que computador. Fá-lo lá, e elas continuam sozinhas.

### Opções do projeto

O menu **…** de um projeto abre as definições do projeto, **Código** (os ficheiros do projeto) e **Lixo**. O **Lixo** guarda as missões e Specs eliminadas; **Restaurar** recupera uma. Apagar de vez faz-se no Desktop.

As **Estatísticas** mostram o gasto em IA, a sua tendência e os tokens, para 7, 30 ou 90 dias e por fornecedor.

### Tablets

Num ecrã largo, as missões mostram a lista ao lado da conversa, e duas missões lado a lado. Com um teclado, **⌘↵** envia, **Esc** volta atrás e **⌘1–3** muda de secção.

### Claro ou escuro

**Definições ▸ Aparência ▸ Tema**, na app, tem **Sistema**, **Claro** e **Escuro**.

## Permissões

O telemóvel segue as mesmas regras que o [servidor MCP](5-mcp-server.md) do Desktop. **Definições ▸ MCP**, no Desktop, decide o que pode fazer: fazer alterações, gastar dinheiro em trabalho de IA ou dar passos que não se podem desfazer. Uma ação desativada diz-o no telemóvel.

Ao lançar uma Spec num rail, ou uma cadeia, vê primeiro o seu limite de tempo e de dinheiro. Escrever a um agente também gasta, e não pergunta. Um passo que não se pode desfazer mostra exatamente o que vai fazer e espera pelo seu **Sim**.

Em **Definições ▸ Móvel**, no Desktop, pode limitar um dispositivo emparelhado a alguns projetos. Esse dispositivo mantém as Specs, os rails e o que precisa de si desses projetos. As missões precisam de acesso a todos os projetos.

## Longe do seu Wi-Fi

Um telemóvel emparelhado fala diretamente com o seu computador, por uma ligação cifrada. Assim, as suas missões, Specs e código nunca passam por um servidor nosso.

Só o emparelhamento com um código e a religação usam um: o telemóvel e o Desktop encontram-se através de uma pequena caixa de correio em specrails.dev. Transporta os dados da ligação (endereços de rede e identificadores dos dispositivos), que expiram ao fim de 60 segundos, e nada sobre os seus projetos.

Na mesma rede Wi-Fi, funciona sem mais. Fora de casa, ponha os dois dispositivos na mesma rede privada, por exemplo com o **Tailscale**: instale-o no computador e no telemóvel e inicie sessão com a mesma conta.

Sem uma rede privada, o telemóvel ainda pode ler os seus projetos e pedir coisas aos seus computadores [através da nuvem](../cloud/4-phone-and-notices.md).

## Se algo não funcionar

- **Não emparelha ou não volta a ligar.** Verifique se os dois dispositivos estão na mesma Wi-Fi ou na mesma rede privada e se a rede não isola os dispositivos uns dos outros. Confirme que o Desktop está aberto e que **Definições ▸ Móvel** mostra o acesso ligado. Depois volte a abrir o ecrã de emparelhamento para obter um QR novo.
- **Aparece Atualize o Specrails Desktop.** Atualize o Desktop no computador e volte a verificar.
- **Uma ação diz que está desativada.** Ative-a em **Definições ▸ MCP** no Desktop.
- **Falta um projeto.** O dispositivo pode estar limitado a alguns projetos em **Definições ▸ Móvel** no Desktop.

## Bom saber

- **Notificações com a app aberta.** O telemóvel avisa-o, em qualquer projeto, quando um rail entrega, se detém (com a regra que o deteve) ou pede para emendar um critério, e quando algo precisa de si. Com a app fechada, o emparelhamento por si só não traz nenhuma.
- **As notificações com a app fechada** chegam [através da nuvem](../cloud/4-phone-and-notices.md#notices), se entrar no telemóvel e as ativar.
- **Mantenha o Desktop a correr.** Um telemóvel emparelhado fala com um Desktop em execução. Se o computador adormecer ou o Desktop fechar, as atualizações em direto param até ele voltar. [Manter o computador ativo](../insights/4-background-processes.md) evita-o.
- **Nada corre no telemóvel.** Os repositórios, as sessões dos fornecedores e o trabalho dos agentes ficam no seu computador.
