# Escolher um loop e acompanhar o rail

Um rail é a faixa onde as specs são construídas. O seu loop é o processo que segue e cada lançamento é uma execução. Uma missão pode lançar rails por si; no Quadro, lança-os você.

## Lançar um rail

1. Arraste uma spec para um rail, ou prima `M` num cartão em foco e escolha o rail.
2. Verifique o motor, o modelo e o loop. Se o projeto tiver vários repositórios, verifique também esses.
3. Prima **Lançar**.

Num repositório Git, cada execução trabalha na sua própria cópia isolada, por isso vários rails podem correr ao mesmo tempo sem tocar na sua pasta. Numa pasta sem Git, a execução trabalha diretamente nos seus ficheiros e não há pull request.

As specs do mesmo rail são construídas em conjunto numa só execução. Ponha as specs independentes em rails separados. **Adicionar rail** cria outro e **Lançar todos** inicia todos os rails prontos depois de confirmar.

## O que um rail executa {#rail-loops}

O loop a escolher para uma spec é o **Implement**:

1. Um arquiteto planeia a alteração.
2. Um programador constrói-a.
3. O Specrails executa as verificações do seu projeto.
4. Um revisor compara o resultado com a spec.

Se as verificações ou o revisor encontrarem um problema, um corretor corrige-o e voltam a analisar. Quando tudo passa, o trabalho torna-se uma [entrega](../missions/3-review-and-delivery.md) para si decidir.

O seletor também lista os seus próprios loops, incluindo os que acrescenta da [galeria de modelos](5-the-loop-builder.md). Se a spec tiver uma [triagem](../specs/1-specs-and-the-backlog.md#triage) e não tiver escolhido um loop, o rail começa com o recomendado.

Outros três loops vêm com a app, mas não se escolhem num rail:

- **Corrigir CI da PR** repara um pull request. Começa em **Corrigir CI / conflitos** numa entrega, numa oferta de uma missão ou em **Executar numa PR…** em **Loops**.
- **Testar em dispositivo móvel** abre a sua app num dispositivo. Precisa do plugin Tapflow e começa depois de uma entrega ou em **Loops**.
- A [passagem do Intent](../missions/6-intent-mode.md#intent-hand-off) começa quando prime **Passar a um rail**.

## Previsão de tempo e custo {#launch-forecast}

Antes de lançar, o rail mostra quanto tempo costumam demorar execuções como esta e quanto costumam custar, por exemplo *Normalmente 6–9 min · 2–4 $ em execuções como esta*. Vem das suas próprias execuções concluídas neste projeto com o mesmo motor. Enquanto não houver pelo menos cinco, diz **Ainda sem histórico suficiente**. O custo só aparece quando o motor cobra por utilização. É uma estimativa, não uma fatura.

**Pode ficar em pausa no orçamento** significa que esta execução pode atingir um dos seus [limites de gasto](../insights/1-analytics-and-cost-tracking.md#daily-budget). Quando um limite se esgota, os lançamentos são recusados até o aumentar ou ele reiniciar.

## Porque é que uma execução espera antes de começar

- **Sem vaga livre.** A app só executa tantos rails ao mesmo tempo quantos o seu computador, o projeto e o fornecedor de IA permitirem. A execução diz o que espera (uma vaga livre, o CPU, a memória ou a quota do fornecedor) e começa sozinha.
- **Limite de revisão.** Em **Definições do projeto ▸ Orçamento** pode definir um **Limite de revisão**: quantas entregas podem esperar por si ao mesmo tempo. Quando é atingido, decida sobre uma antes de lançar algo novo.
- **Uma verificação falhada.** **Lançar todos** verifica o espaço livre em disco e se os seus motores e o GitHub têm sessão iniciada. Corrija a verificação falhada e escolha **Verificar novamente**.

## Limites de utilização {#usage-limits}

Os planos de subscrição limitam quanto pode usar num período. Quando uma execução atinge esse limite, fica em pausa em vez de falhar e retoma sozinha quando o limite reinicia. Também pode escolher:

- **Retomar agora**.
- **Não retomar sozinha**, para a deixar em pausa.
- **Continuar agora com** outro fornecedor, quando a execução o permitir. O trabalho feito até aí é mantido.

Numa missão, escolha se quer continuar quando o limite reiniciar ou já, com outro fornecedor.

## Pausar ou parar

Num rail em execução, **Pausar** espera que o passo atual termine e **Retomar** continua a mesma execução. **Parar** termina-a; ainda pode [continuá-la](2-the-job-detail-view.md) mais tarde. As execuções que não podem pausar mostram apenas **Parar**.

## Trabalhar num branch de integração {#integration-branch}

O branch de integração é onde o seu trabalho se junta, por exemplo `staging`. O trabalho novo parte dele e **Integrar localmente** integra nele. Defina-o em **Definições do projeto ▸ Branch**. Se o deixar vazio, é o branch predefinido do repositório.

Cada repositório pode ter o seu: **Definições do projeto ▸ Geral** e depois **Editar** no repositório. Aí também pode ativar **Fazer push depois de integrar localmente**, que também envia o branch para `origin` depois de cada integração local. Nunca força: se o push for rejeitado, a entrega diz-o e o seu trabalho fica neste computador.
