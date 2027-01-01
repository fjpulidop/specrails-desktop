# Construir uma Spec em direto ou sozinha

Um agente constrói uma Spec, do início à entrega, na própria conversa da Spec. Trabalha na sua própria cópia do código, no seu próprio branch, nunca na pasta do seu projeto. Pode ler, planear, escrever código, executar o projeto e os seus testes, e usar subagentes. O que muda é se você está presente.

## Em direto

Escolha **Construir agora**, no Intent ou numa Spec guardada. Fica na conversa (o painel diz **Consigo**) e o agente pergunta-lhe antes de:

- emendar um critério,
- corrigir algo fora da Spec,
- abrir o pull request: quando tudo passa, **Tudo passa. Entregar?** espera pelo seu **Entregar**.

Pergunta sobre as dúvidas que mudariam o resultado. O que pedir pelo caminho entra na Spec com as suas palavras, e é comprovado como o resto. Por omissão não há limite de tempo nem de gasto: você está a acompanhar.

## Sozinha, num rail

Escolha **Deixá-lo construir sozinho**. Um Intent vai diretamente para um rail com as regras do projeto; **Limites…** mostra-lhas primeiro. Numa Spec guardada, **Deixá-lo construir sozinho…** abre a janela: o **limite** da Spec (o máximo de tempo que o agente pode trabalhar e o máximo que pode gastar) e as outras regras em **Mais regras**. **Lançar** inicia-a (o painel diz **Num rail**).

Se tiver mais de um computador e o projeto estiver num perfil na nuvem, a janela tem também **Onde**: este computador ou [outro dos seus](../cloud/3-ask-another-computer.md#where).

Não está ninguém presente, por isso o agente não pergunta: decide e regista porquê, corrige o que estiver entre ele e a entrega, e entrega sozinho. Um **supervisor** mantém-no em andamento dentro das [regras](2-rules-and-limits.md) da Spec:

- Um turno que acaba sem entrega: diz ao agente que continue.
- A maior parte do limite já usada: diz ao agente que avance para uma entrega.
- A mesma falha uma e outra vez: primeiro um aviso para mudar de abordagem, depois uma paragem.
- Falta por agora algo de que o agente precisa, como a ligação ou margem no plano do fornecedor: espera, continua a tentar e retoma sozinho.
- A app reinicia: o rail retoma.
- Depois da entrega, as verificações do pull request falham ou ele deixa de integrar sem conflitos: acorda o agente para as corrigir.

**O que o supervisor fez**, no painel da Spec, lista cada uma destas situações, uma linha cada.

Trabalham dois rails ao mesmo tempo, a menos que escolha outro número, até quatro, em **Rails em simultâneo** (**Definições**). Os restantes mostram **A aguardar vaga** até haver uma.

## Enquanto um rail espera {#waits}

O que é passageiro não para uma Spec. Ela mostra **Em pausa** e porquê, com a hora da próxima tentativa, e continua sozinha assim que o seu agente obtém resposta:

| O que diz | O que espera |
| --- | --- |
| **Em pausa: limite de utilização** | Margem no plano do fornecedor |
| **Em pausa: sem ligação** | A rede |
| **Em pausa: serviço indisponível** | O serviço do fornecedor |
| **Em pausa: é preciso iniciar sessão** | A sua sessão: as [Pendências](../getting-started/7-the-inbox.md) dizem o que fazer |
| **Em pausa: o agente está a falhar** | Que o seu agente volte a funcionar. Se demorar meia hora, as Pendências avisam-no |
| **Em pausa: limite de gasto** | Que um [limite de gasto](../insights/1-spend-and-limits.md#daily-budget) seja reposto, ou que o aumente |

Volta a tentar ao fim de um minuto, depois cada vez com menos frequência, e pelo menos de meia em meia hora. Uma só Spec tenta por todas as que esperam o mesmo. **Tentar novamente** tenta de imediato.

O tempo de espera não conta para o limite, nem as horas em que o seu computador está suspenso. Enquanto espera por algo que volta sozinho, o Specrails mantém o computador acordado, no máximo seis horas. Um portátil com a tampa fechada suspende na mesma, e os rails continuam quando o abrir.

Uma Spec terminada que não pode ser entregue, porque não há ligação ou porque o Git lhe pede para iniciar sessão, mantém o seu trabalho e é entregue assim que for possível.

## Alternar entre os dois

- **De em direto para sozinha**: **Deixá-lo continuar sozinho…**. A mesma conversa, a mesma cópia; o agente continua sem perguntar.
- **De sozinha para em direto**: escreva na sua conversa, ou escolha **Trabalhar com ele em direto**. O supervisor deixa de o empurrar e o agente responde-lhe. Se apenas escrever, e ninguém voltar a escrever durante meia hora, o agente continua sozinho; com **Trabalhar com ele em direto** fica consigo.

## Quando um rail para

Uma Spec construída sozinha só para quando uma regra a para, ou quando precisa de algo que só uma pessoa tem (uma chave, uma conta, uma permissão). Para de forma limpa: o agente regista onde está, o trabalho fica na sua cópia e a Spec diz **Parada por** e a regra. Se o seu último turno falhou, diz também o que o fornecedor respondeu. As Pendências mostram-na, com três opções:

- **Retomá-la em direto**: continuar com o agente na conversa.
- **Relançar com mais margem…**: dar-lhe o que lhe faltou, como um limite mais alto, e lançá-la de novo. Continua de onde parou: o mesmo trabalho, as mesmas decisões e constatações.
- **Descartar**: pôr a Spec de lado. O seu trabalho fica e pode ser restaurada.

## A lista de rails {#rails-list}

**Rails** lista todas as Specs que o agente constrói sozinho: na metade direita do Quadro e no painel lateral de uma missão. Cada linha mostra o seu estado (**A aguardar vaga**, **A trabalhar sozinho**, **A entregar**, **A vigiar os checks**, **Em pausa** e porquê, com **Tentar novamente**, **Entregue** ou **Parada**), o tempo e o gasto face ao seu limite, e a última linha do supervisor. Clique numa linha para abrir a sua conversa. Uma Spec de uma cadeia aparece, em vez disso, no cartão da sua cadeia, com os mesmos dados.
A lista tem dois separadores. **Ativos** mostra o que está em curso, espera por si ou falta integrar, e os planos ainda não lançados. **Arquivados** mostra o que foi concluído ou cancelado, do mais recente para o mais antigo: clique numa cadeia para ver as suas Specs. Tudo passa de um para o outro por si só.

Quando um rail entrega, se detém pede para emendar um critério ou precisa que inicie sessão, você recebe uma notificação no computador e, enquanto o Companion estiver aberto, no telemóvel.

Com o Companion fechado, o seu telemóvel pode avisá-lo [através da nuvem](../cloud/4-phone-and-notices.md#notices).
