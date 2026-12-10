# Rever e entregar a alteração

Quando uma execução termina, o seu trabalho espera por si numa entrega. Veja o que mudou e como foi verificado e depois decida o que lhe acontece. Nada chega ao seu projeto nem ao GitHub até você dizer.

## Escolher o que acontece a uma entrega {#pr-decision}

O cartão da entrega mostra um botão principal para o passo seguinte e **Rever**, que abre o pacote de revisão. O resto fica em **Mais ações**.

| Ação | O que faz |
| --- | --- |
| **Criar PR** | Envia o branch e abre um pull request em rascunho |
| **Publicar** | Abre o pull request em rascunho para a revisão da sua equipa |
| **Integrar localmente** | Integra o resultado no seu branch de integração neste computador. Não precisa do GitHub; confirma primeiro |
| **Mudar para o branch** | Coloca o branch na pasta do projeto para o poder experimentar |
| **Descartar** | Fecha a entrega e devolve as suas specs ao backlog. Confirma primeiro |

O Specrails nunca faz merge de um pull request: é você ou os seus revisores que o fazem no GitHub.

Uma execução normalmente abre um pull request novo. Para acrescentar o seu trabalho a um que já está aberto, escolha **PR nova** no rail antes de lançar e indique o pull request, ou escreva o seu número. A execução trabalha nesse branch e faz push para ele. Não se podem usar pull requests de forks.

## Ler o pacote de revisão

O **Resumo** contém o veredicto, os botões de decisão e estas secções, quando se aplicam:

- **O que ver**: a lista curta do revisor de IA com riscos, código que nenhum teste cobre e verificações que só uma pessoa pode fazer. Comece por aqui.
- **Pré-visualização do merge**: se a alteração ainda se integra sem conflitos.
- **Precisa de olhos humanos**: regras do projeto que nenhuma verificação automática consegue confirmar.
- **Requisitos demonstrados**: quantos requisitos da spec um teste aprovado prova.
- **Derivação**: numa alteração construída num [Intent](6-intent-mode.md), quanto dela a spec explica.
- **Vale a pena ver antes de aceitar**: avisos, como dependências que não instalaram, uma pontuação baixa do revisor, código sem testes ou **Não verificado localmente**.
- **O que pediu**, **O que foi feito**, **O que o agente fez** e **Como foi verificado**. A última separa o que o Specrails mediu, o que a IA comunicou e o que o revisor pontuou.

Leia com cuidado **Não é uma entrega limpa**: a alteração passou, mas com evidências mais fracas. Uma verificação pode ter falhado e depois passado quando voltou a correr, uma verificação pode ter sido dispensada por decisão sua, ou a alteração pode ter sido integrada sem voltar a ser verificada.

As **Alterações** mostram todos os ficheiros alterados, na disposição **Unificado** ou **Dividido**, com as notas do revisor sob as linhas a que se referem. Selecione linhas e escolha **Pedir uma alteração ao agente** para guardar a nota na spec para a sua próxima execução. O botão **Abrir no** abre o ficheiro no editor escolhido em **Definições ▸ Código**. Use `j` / `k` para passar de um ficheiro a outro, `n` / `p` entre notas e `v` para marcar um ficheiro como visto.

Para mandar alterar algo já, escolha **Pedir alterações** no Resumo e descreva-o. O agente continua no mesmo branch e atualiza esta entrega. **Descartar isto** descarta-a.

## Quando o branch base avançou

O Specrails verifica cada entrega face ao seu branch base como está agora, sem tocar na sua pasta. Diz-lhe quando a alteração tem conflitos com a base, quando colide com a entrega de outro rail e quantos commits a base avançou. Isto precisa do Git 2.38 ou posterior.

- **Conflitos.** Se o pacote oferecer **Resolver e verificar**, um agente resolve o conflito na cópia própria da entrega e volta a correr as verificações. A entrega original continua disponível e é você que decide se integra.
- **A base alterou os mesmos ficheiros.** **Integrar localmente** pára e diz que o resultado combinado nunca foi verificado. Escolha **Atualizar e verificar** para pôr a entrega em dia e verificá-la de novo, ou **Integrar mesmo assim**.

## Integrar localmente com alterações por confirmar

Não precisa de uma pasta limpa. As alterações que não tocam nos ficheiros entregues ficam onde estão. As alterações sobrepostas são guardadas num stash do Git e repostas depois. Se a reposição der conflito, a integração mantém-se, o stash é conservado e o cartão oferece **Restaurar as minhas alterações**.

## Manter o pull request a verde {#pr-ci}

Depois de criar um pull request a partir de uma missão, a conversa propõe-se vigiar e corrigir a sua CI. Escolha **Iniciar** ou use **Corrigir CI / conflitos** na entrega mais tarde. O loop **Corrigir CI da PR** espera pelas verificações, corrige as que falham, resolve os conflitos com o branch base, verifica no seu computador e faz push para o mesmo pull request até as verificações passarem.

Nunca faz push forçado, não enfraquece uma verificação, não publica, não faz merge nem fecha o pull request. Se não conseguir terminar, pára e diz porquê.

## Quando uma execução lhe pergunta algo {#run-questions}

Uma execução pode parar para lhe perguntar em vez de adivinhar, na missão, nas pendências, no rail e na janela da execução. Não custa nada enquanto espera. As perguntas habituais:

- **Uma verificação continua a falhar**, ou só passa às vezes: tente outra correção, volte a correr as verificações ou pare.
- **O revisor ainda tem objeções** depois das correções automáticas: permita mais uma ronda ou pare.
- **A alteração faz algo que ninguém pediu** (Intent): mantenha-o como requisito, reverta-o ou volte ao Intent.
- **Uma verificação não pode correr neste computador**: corrija o computador e volte a correr, ou deixe essa verificação de fora. Deixá-la de fora faz com que a entrega conte como evidência mais fraca.

Escolha uma opção ou escreva a sua própria resposta.

## Vários repositórios

Cada repositório tem a sua própria entrega e o seu próprio pull request, e você decide sobre cada um. Se um depender de outro, entregue por ordem: ir primeiro é recusado com **Integre primeiro os pull requests de que depende**. Ainda o pode forçar com **Avançar mesmo assim**.

## Se uma entrega estiver bloqueada

Leia o motivo no cartão, resolva-o e use o botão que ele oferece, como **Tentar novamente**. Não apague o worktree da execução para fazer o cartão desaparecer: pode conter a única cópia do trabalho.
