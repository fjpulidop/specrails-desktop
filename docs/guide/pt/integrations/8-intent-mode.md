# Intent: diga o problema, não a solução {#intent-mode}

Escrever código deixou de ser a parte lenta de construir software. O lento é saber o que construir e verificar que foi construído corretamente. O Intent parte daí. Escreve o **intent**: o problema, o resultado que pretende, como saberá que funcionou, quem e o que é afetado, os limites e o que ainda ninguém sabe. Não escreve a solução. O Specrails deriva a spec do seu intent, e o utilizador revê a spec em vez de a escrever.

A partir de um intent há dois caminhos equivalentes:

- **Explorar**: construa em conjunto com um agente numa sessão de Intent isolada (o seu próprio branch, uma cópia à parte do seu projeto). Quando o resultado estiver certo, um rail deriva a spec do que construiu.
- **Delegar**: o agente escreve a spec a partir do intent, o utilizador revê-a e um rail constrói-a.

Explorar serve para descobrir; Delegar, para construir o que já está claro. Nenhum é recomendado: quem escolhe é o utilizador.

## O intent

Um intent tem seis partes, e nenhuma para a solução:

| Parte | O que leva |
| --- | --- |
| **Problema** | O que está errado hoje, para quem e quando dói. |
| **Resultado pretendido** | O que é verdade quando está resolvido. Uma **hipótese** opcional lê-se *Acreditamos que … vai produzir …; saberemos que funcionou quando …*. |
| **Como saberemos** | Sinais observáveis de que o resultado aconteceu («um utilizador novo conclui a configuração em menos de 2 minutos»). Tornam-se critérios de aceitação. |
| **Quem e o que é afetado** | Pessoas, ecrãs ou sistemas. |
| **Restrições** | Limites que qualquer solução deve respeitar. |
| **Perguntas em aberto** | O que ainda ninguém sabe. Os agentes investigam-nas em vez de adivinhar. |

Se mencionar uma solução («adicionar uma cache Redis»), o intent guarda para que serve («a API responde em menos de 200 ms») como resultado pretendido, e a sua solução passa a ser uma restrição (exige-a) ou uma pergunta em aberto (é uma opção).

Qualquer spec pode ter um intent. Fica acima da descrição no detalhe da spec, onde pode editar cada parte; uma spec sem intent mostra uma ação compacta **Adicionar intent**. Enquanto edita, **Guardar intent** é o botão principal, **Esc** cancela e **⌘/Ctrl+Enter** guarda. Cada pergunta em aberto respondida mostra a resposta sob a etiqueta **Resposta** e, quando já não resta nenhuma em aberto, o título passa a **Perguntas · N respondidas**. Uma spec cujo intent ainda tem perguntas em aberto mostra no quadro uma pequena bússola com o número delas, em qualquer vista do quadro (post-it ou linha). O intent fica no Specrails, como **Fora do âmbito**, e nunca é escrito no Jira.

## De onde vem um intent

- **Numa missão (a predefinição).** Quando descreve um trabalho, o agente entrevista-o como um analista. Pergunta pelos utilizadores, pelos limites e por como saberá que funcionou, e mostra um cartão **Intent** com cada parte e duas leituras do seu pedido. Clique numa leitura para responder, ou responda por palavras suas. Enquanto o intent não estiver acordado, cada pergunta em aberto do cartão é um botão que preenche a sua resposta no compositor, e uma pílula diz quantas ainda estão abertas. Quando é acordado, a pílula mostra **Acordado**, as leituras dão lugar a **Leitura confirmada** e o cartão oferece **Explorar** e **Delegar** lado a lado sob **Como quer continuar?**; os dois caminhos continuam no cartão mesmo depois das suas mensagens seguintes, e um intent longo é encurtado com **Ver o intent completo**. O chip **Começar por um problema** no ecrã inicial da missão inicia essa entrevista. Uma spec que o agente escreva a partir dele leva o intent automaticamente. Para saltar a etapa do intent numa missão, envie `#noframe`; `#frame` volta a ativá-la.
- **Em Adicionar spec.** **Intent** é o primeiro modo e abre por predefinição (assinalado como **Predefinido**). Descreva o problema, não a solução; três chips acima do editor, **Problema**, **Quem afeta** e **Como saberemos**, inserem uma linha para preencher (*Problema:*, *Quem afeta:*, *Saberemos que funcionou quando:*). Clique em **Escrever o intent e uma spec**: uma única passagem de IA escreve o intent e depois a spec derivada dele, pronta para rever. Quick, Explore e Raw continuam lá. Se o intent não puder ser escrito, recebe na mesma a spec, sem intent, e um aviso informa-o disso; se a geração falhar, o seu texto continua no editor. Uma spec **Raw** agora não recebe intent: pode adicioná-lo mais tarde a partir da spec.

## O intent acompanha o trabalho

- Todo o agente que trabalha na spec recebe primeiro o intent, assinalado como fonte de verdade do *porquê* e do *resultado pretendido*, nunca do *como*. Isto inclui o planeador, o programador, o revisor e o agente da sessão de Intent. O revisor também avalia o trabalho face ao resultado pretendido e aos sinais.
- Quando um rail entrega uma spec que tem intent, o Specrails escreve-o como `intent.md` na alteração do OpenSpec da execução, ao lado da proposta, do design e das tarefas. Assim o intent fica no Git junto com o código. (Uma execução em lote que abranja várias specs não escreve nenhum.)

## Explorar: iniciar uma sessão de Intent

Escolha **Explorar** num cartão de intent acordado. Abre-se uma confirmação, **Explorar com o agente**: o Specrails cria uma cópia à parte do projeto no branch próprio do Intent, onde o agente pode escrever código, e o seu branch principal não é alterado. Clique em **Começar a explorar**. No quadro aparece uma spec provisória com o seu intent e a etiqueta **Em Intent** (clique nela para voltar à missão), e o primeiro turno do agente parte do intent.

## Começar um Intent a partir de uma spec existente

Qualquer spec pode ser construída em Intent, não só uma ideia nova. Intent e Implement continuam a ser duas formas equivalentes de trabalhar nela:

- no quadro, clique com o botão direito numa spec e escolha **Explorar com o agente** (em alternativa a arrastá-la para um rail); no detalhe da spec, **Explorar com o agente** fica ao lado de **Mover para um rail**;
- numa missão, quando pede para implementar uma spec sem indicar um rail, o agente mostra um cartão de dois caminhos para essa spec sob **Como quer continuar?**: **Explorar** trabalha nela consigo e **Delegar** lança-a num rail;
- um cartão de lançamento em rail com uma única spec também oferece **Explorar com o agente** ao lado do lançamento.

As três portas abrem primeiro a mesma confirmação: o título da spec, um resumo do respetivo intent, o motor que vai trabalhar e, só num projeto com vários repositórios Git, um seletor **Repositório** (apenas repositórios Git; o repositório da spec, ou, se não houver, o principal, vem pré-selecionado; as setas mudam a escolha). Nada começa até clicar em **Começar a explorar**; **Cancelar** deixa a spec como estava. A partir do menu do quadro, o detalhe da spec abre com essa confirmação por cima. Quando o Intent começa, a missão passa para a frente e um aviso diz **A explorar a spec #N em <branch>** com **Abrir a missão do Intent**. O branch do Intent recebe o nome da spec em palavras inteiras, até 48 caracteres, nunca cortado a meio de uma palavra (`feat/1-alta-sin-clave-de-api-proyecto`).

A própria spec fica **Em Intent**: não é criada nenhuma spec provisória e o primeiro turno do agente recebe a spec (primeiro o intent e depois os critérios de aceitação, Contract Layer, itens fora do âmbito e addenda abertos). Iniciado a partir do quadro, o Intent abre na missão da própria spec ou numa missão nova com o nome da spec. Uma spec que já está em Intent oferece, em vez disso, **Abrir a missão do Intent**, e o cartão post-it deixa de oferecer **Mover para um rail**. **Explorar com o agente** fica desativado, com o motivo ao passar o rato, quando a spec está concluída ou cancelada, está num rail ou o Intent não está disponível.

**Descartar** devolve a spec exatamente como estava, com o estado anterior: a sua spec nunca é eliminada. Quando o Intent é entregue, a spec é reescrita a partir do que foi construído e, antes disso, o texto original fica guardado como comentário, **Original spec before Intent**, para que nada se perca. O intent em si nunca é reescrito: apenas as suas perguntas em aberto recebem as respostas que o trabalho resolveu. Uma spec já associada ao Jira atualiza a mesma issue e move-a para o estado mapeado para revisão; não é criada uma segunda issue.

## Trabalhar em vários repositórios {#intent-multi-repo}

Num projeto com vários repositórios, um mesmo Intent pode trabalhar em mais do que um. O cartão do Intent nomeia-os (*Trabalha em A, B, C*), e o agente pode adicionar outro repositório quando o trabalho o exigir.

- Cada repositório tem o seu próprio worktree, e todos estão no mesmo branch. O agente só escreve dentro deles, e o registo da execução nomeia o worktree de cada repositório.
- Quando o pull request de um repositório tem de entrar antes do de outro, o agente regista essa ordem de lançamento (A → B, ou A & B → C). Cada pull request indica depois de quais deve ser integrado, e um merge fora dessa ordem é recusado.
- Cada repositório tem a sua própria alteração do OpenSpec.
- **Ver alterações**, as **Alterações** da entrega e o pacote de revisão cobrem todos os repositórios, medidos a partir do commit em que o Intent começou.

**Passar a um rail** congela todos os worktrees e lança uma única entrega para o grupo inteiro, com um pull request por repositório. A descrição de cada pull request tem um bloco *Part of a multi-repository change* que lista os repositórios irmãos com as ligações dos respetivos pull requests e *Merge after: …*. Fazer merge ou publicar um repositório antes daqueles de que depende é recusado com **Integre primeiro os pull requests de que depende**; ainda assim pode forçar depois de confirmar, com **Avançar mesmo assim**. Quando a execução corre bem, a alteração do OpenSpec de cada repositório é arquivada e as suas specs integradas; uma alteração que não possa ser arquivada fica ativa nesse pull request. **Voltar ao Intent** e **Relançar** funcionam para todos os repositórios.

## Enquanto está em Intent

O modo Intent aparece onde quer que olhe, com a cor própria do Intent: o compositor mostra um chip **Intent** ao lado do de autonomia e a sugestão *Diga ao agente o que mudar neste Intent…*; o título da missão indica **Em Intent**, tal como a respetiva linha na lista de missões. A conversa assinala onde entrou e saiu do Intent, e as respostas do agente escritas em Intent levam uma pequena marca **Intent** ao lado da hora.

A faixa logo acima do compositor mostra o Intent numa linha curta: o estado, **A explorar · 7 ficheiros**, **Pausar** e **Passar a um rail**. **Passar a um rail** está sempre lá e torna-se a ação principal, preenchida, assim que houver ficheiros alterados no branch do Intent. Enquanto nada tiver sido construído (nenhum ficheiro alterado em nenhum repositório), a passagem é recusada e di-lo: peça primeiro ao agente que construa a alteração. Quando uma ação não está disponível (o Intent ainda está a guardar, há outra ação em curso), passar o rato sobre ela explica o motivo. Abra a linha pela seta, como qualquer outra execução, para ver o resto:

- o **branch** (clique para copiar o nome), as **alterações** com as linhas adicionadas e removidas (clique para listar cada ficheiro alterado com o estado e os +/−) e o **custo até agora**, conforme faturado pelo fornecedor. Mostra `—` até que um turno tenha custo indicado, e nunca uma estimativa; um `*` indica um total que deixa de fora turnos sem preço, com uma nota a dizer quantos;
- **Pré-visualizar** enquanto a app do Intent estiver em execução (ver abaixo);
- **Descartar**, à parte, elimina as alterações do Intent, o respetivo branch e a spec provisória. A confirmação lista o que perde: os ficheiros alterados com os +/−, o branch e a spec.

**Pausar** para o agente e mantém as suas alterações e a spec. A linha passa então a mostrar **Retomar**.

Pode escrever enquanto o agente trabalha: no Intent, a sua mensagem **interrompe** a etapa atual (o botão de enviar passa a ser um raio) e o agente continua de imediato com a nova informação. Enquanto o Intent está aberto, a faixa de git abaixo do compositor sai do caminho: o painel do Intent já mostra o respetivo branch.

## Experimentar a app

O próprio agente do Intent executa o typecheck e os testes para verificar o trabalho. Quando há algo para experimentar, pergunta com três opções: **Start the app**, **Start and expose on the local network** ou **Not now**. Expor a app permite abri-la num telemóvel na mesma Wi-Fi ou VPN, e qualquer pessoa nessa rede lhe pode aceder.

Quando a app está no ar, o agente indica os endereços como ligações e o painel do Intent mostra **Pré-visualizar** com um ponto verde: abre a app no seu browser. O menu tem o endereço de rede e **Parar app**. A app corre a partir da cópia do Intent, nunca do seu checkout principal, e o Specrails encerra-a quando pausa, descarta ou entrega o Intent.

## Passar a um rail {#intent-hand-off}

Quando estiver satisfeito com o resultado, clique em **Passar a um rail**. A linha passa a mostrar **Pronto para passar a PR** e abre uma única linha acima: *O Rail 2 vai transformar os seus 7 ficheiros alterados numa PR revista. Se falhar, o seu trabalho fica a salvo.* Clique em **Lançar**, ou em **Ainda não** para voltar ao Intent; **Esc** equivale a **Ainda não**; um clique fora apenas recolhe a linha, e a faixa continua em **Pronto para passar a PR** com **Lançar**. Se o motor da sua conversa não puder fazer a passagem a um rail nesta máquina, uma nota logo abaixo da linha avisa e é usado o motor predefinido do rail.

O rail, o motor, o modelo e o esforço já vêm escolhidos (um rail livre e o motor da sua conversa). Para os mudar, abra **Ajustar opções**; aí também vê o que mudou. O custo até agora aparece na linha principal. As suas escolhas são mantidas se clicar em **Ainda não** e passar a um rail mais tarde. Enquanto a passagem a um rail é iniciada, a faixa mostra o lançamento sem lacunas e depois acompanha a execução etapa a etapa. Se o limite de revisão ou um orçamento for atingido, a linha avisa e nada é lançado. Se a execução não aparecer em 45 segundos, a faixa deixa de rodar e mostra **Ainda a passar ao Rail 2…** com **Atualizar**, que volta a verificar e continua à espera até a execução aparecer.

O rail deriva a spec e a respetiva alteração de spec a partir do que construiu, verifica e revê, e o cartão de entrega aparece na missão como em qualquer execução.

### Verificações antes da revisão {#intent-checks}

A execução verifica com os comandos de verificação do projeto ou, se não houver, com os testes próprios de cada repositório (o seu script de teste, pytest, go test ou cargo test), mais os comandos que as tarefas da alteração propõem. Quando uma verificação não pode correr nesta máquina (não há verificação nenhuma, falta uma ferramenta, ou um registry privado responde 401), a execução para na verificação e diz o que adicionar.

Se a sua CI verifica a alteração de qualquer forma, abra **Ajustar opções** e ative **Deixar a verificação à CI se uma verificação não puder correr aqui**. Vem desativada por predefinição. Com ela, uma verificação que não pode correr aqui já não para a execução: esta segue até à revisão, onde o revisor lê o código e os testes, arquiva a alteração e entrega. As verificações que podem correr continuam a decidir. O pacote de revisão avisa então *Não verificado localmente: uma verificação não pôde correr aqui e a verificação foi deixada à CI. Revê a CI do pull request antes de fazer merge.*, e a descrição do pull request começa com *Not verified locally.* **Relançar** mantém a sua escolha. Quando uma execução volta porque uma verificação não pôde correr, o agente do Intent oferece esta opção.

Se a execução falhar por um motivo técnico, o trabalho volta sozinho para este Intent, intacto: o cartão diz em palavras simples o que falhou (os códigos ficam em **Detalhes técnicos**) e o agente recebe o erro e explica-o. Se a revisão pedir alterações, o cartão oferece **Voltar ao Intent** ou **Relançar**. Assim que o trabalho é integrado, a missão fecha o Intent com um cartão de sucesso com o nome da sua spec: quanto mudou (ficheiros, custo, tempo, branch), como chegou ao projeto (o pull request, ou *Integrado localmente em main*), a spec reescrita a partir do que construiu, a alteração de spec arquivada, a issue do Jira, se houver, e as perguntas em aberto que o trabalho respondeu. Aparece de imediato e completa-se enquanto a spec é reescrita. Por baixo, **Abrir a spec** e **Ver o pull request** levam-no mais longe.

## Bom saber

- O Intent só escreve no seu próprio branch. Fora do Intent, as missões continuam só de leitura.
- Um Intent por missão de cada vez. A pausa sobrevive a um reinício da app.
- Se a cópia do projeto do Intent desaparecer, o Intent fica assinalado como **precisa de revisão** (só para informação, nada a decidir) e nada é eliminado.
- A faixa nunca troca a execução que está a ver. Se outra passar a precisar de si entretanto, o respetivo nome no seletor da faixa mostra **precisa de si**.
- O Jira não recebe nada enquanto está em Intent nem se o descartar.
- O custo do Intent aparece em Análises como uma superfície própria, **Intent**, e dentro do bloco de missões do agente.
