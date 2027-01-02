# Verificação, revisão e entrega

Uma Spec está feita quando o Specrails aceita a sua entrega, não quando o agente o diz. Entregar passa pela mesma porta, em direto ou sozinho, e para no primeiro passo que falha, dizendo exatamente o que falta.

1. **Cada critério tem a sua prova**, ou uma nota quando cabe a si julgá-lo.
2. **Uma verificação completa** do conteúdo atual passa, sem falhas novas.
3. **Uma revisão independente** face à Spec aprova-a.
4. **Uma entrega limpa**: o Specrails faz commit do trabalho, faz push do branch e abre um pull request em rascunho.

## A prova de cada critério

Para cada critério, o agente regista como se demonstra:

- **Um teste**: o comando que o executa. Tem de passar quando é registado, e de novo no conteúdo final.
- **Uma evidência**: um comando cuja saída o mostra, ou uma captura. O Specrails guarda a saída fora do seu repositório.
- **Uma nota**, para um critério que cabe a si julgar: onde olhar e o que deve ver. A entrega lista-a para si.

Que teste prova que critério fica guardado na Spec, não no seu código: os seus testes não levam nomes do Specrails.

## Verificação

A verificação executa as verificações do projeto, mais a prova de cada critério, sobre o conteúdo tal como está. Cada falha vem classificada, para que distinga o que a alteração partiu do que já estava partido:

| Classe | O que significa | Trava a entrega? |
| --- | --- | --- |
| Uma falha desta alteração | A alteração partiu-o | Sim |
| Já falhava antes | Falha da mesma forma no código de partida | Não; é comunicado |
| Passou à segunda tentativa | Falhou e depois passou ao ser executado de novo | Não; é comunicado |
| Não conseguiu arrancar nesta máquina | Falta algo neste computador | Sim; o agente corrige a máquina |

O conteúdo que não mudou desde a última verificação não é verificado de novo: o último resultado mantém-se. **Última verificação**, no painel da Spec, diz se ainda descreve o conteúdo tal como está agora.

As verificações do projeto são os comandos em **Definições do projeto ▸ Comandos de verificação**. Se não houver nenhum definido, o Specrails usa as verificações que encontra no repositório e, caso contrário, as que o agente propõe; a entrega di-lo. Veja [as verificações e regras do seu projeto](../settings/7-existing-projects.md).

## Revisão

Outro agente, que não pode alterar nada, lê a Spec com as suas emendas e decisões, o diff e a prova de cada critério. Pode começar assim que o trabalho e os seus testes estiverem escritos, enquanto quem o construiu ainda o experimenta; o que mudar depois também é lido, e nada é entregue se esse mesmo conteúdo não passar nas suas verificações. Usa o modelo que o projeto escolhe para as revisões; por omissão, o fornecedor e o modelo da conversa que constrói a Spec.

Responde com constatações (`R1`, `R2`…), cada uma ligada a um critério, a uma restrição, a algo que ninguém pediu ou a um defeito, e cada uma marcada como **Bloqueia** ou **Nota**. Bloqueiam duas coisas: uma Spec que não se cumpre e aquilo que prejudicaria quem usa o resultado, mesmo que nenhum critério o mencione (um valor errado, uma encomenda feita duas vezes, algo que se perde ou que é visto por quem não deve, um beco sem saída, algo inventado sobre o mundo real). Também verifica que cada prova demonstra mesmo o seu critério, que nenhuma emenda baixa o que foi pedido, e o que a alteração tocou fora da Spec, como testes existentes que alterou ou removeu.

Há uma revisão completa e depois até duas rondas de revisão que olham só para o que mudou e para as constatações anteriores. Uma nota nunca bloqueia. O agente corrige antes de entregar as que se resolvem num minuto, mesmo quando constrói sozinho; as outras vão para o pull request, com o motivo se deixou alguma como estava. Se as revisões se esgotarem e uma constatação ainda bloquear:

- **Em direto**, escolhe você: **Entregar com as constatações à vista**, ou continuar a trabalhar com o agente.
- **Sozinho**, o rail entrega o rascunho com as constatações listadas no topo.

## Entrega

Entregar faz commit só do trabalho (nenhum dos ficheiros próprios do Specrails), faz push do branch da Spec e abre um pull request em rascunho em cada repositório. O Specrails escreve a descrição a partir da Spec: cada critério com a sua prova, decisões, emendas, reparações fora da Spec, o que já falhava, o que só passou à segunda tentativa e o que fica para você ver.

- O agente não inventa nada do mundo real que alguém vá ler. Uma morada, um número de contacto, um preço ou um texto legal que ninguém deu fica vazio; o pull request di-lo no início, e também se lê ao lado do botão **Integrar**. Diga ao agente o que é, ou escreva-o diretamente e carregue em **Já está preenchido**.
- Um repositório sem remoto é entregue no seu branch local, e a Spec diz qual.
- Num repositório que não está no GitHub é feito push do branch, e essa é a entrega: não há pull request.
- Entregar de novo depois de mais trabalho acrescenta commits ao mesmo pull request. O histórico nunca é reescrito.
- Quando o tiver visto e quiser outra coisa, diga-o na conversa. Entra primeiro na Spec, como um critério com as suas palavras, e depois é construído, comprovado e entregue no mesmo pull request.
- Se se trabalhar depois de uma entrega em direto, a Spec mostra **Entregar de novo**. Cada entrega abre mais uma ronda de revisão que olha para o que foi corrigido, para que uma constatação resolvida se feche em vez de sair em aberto.
- Depois de uma entrega construída sozinha, o rail vigia as verificações do pull request e corrige-as, ou um conflito com o branch base, dentro do mesmo limite. Quando as verificações passam, o rail termina.

## Integração {#merging}

Depois de entregue, o painel da Spec diz se o GitHub já aceita o seu pull request e oferece **Integrar**. O agente nunca integra: quem o faz é você, a partir daqui ou no GitHub.

- **Integrar** só fica ativo quando todos os pull requests da Spec podem ser integrados: as suas verificações passam, integram sem conflitos e o repositório não pede mais nada.
- Depois de confirmar, o Specrails integra exatamente o commit cujas verificações passaram (se entretanto foi feito push de mais alguma coisa, o GitHub recusa), marca primeiro um rascunho como pronto e usa um commit de merge quando o repositório o permite. O branch é mantido ou apagado conforme o repositório indicar. A Spec fecha-se de imediato.
- Enquanto ainda não puder ser integrado, a linha diz porquê e volta a consultar o GitHub a cada meio minuto.
- O que o seu agente pode corrigir, o botão pede-lhe que o faça, na própria missão da Spec: **Resolver conflitos** (o branch base avançou), **Corrigir verificações** (uma verificação falha) ou **Atualizar** (o repositório pede-o antes de integrar). O agente traz o branch base com um merge, nunca com um rebase, corrige o que falta e volta a entregar no mesmo pull request; premir o botão é o seu sim a essa entrega. Até o pull request mudar, a linha diz que o agente está a tratar disso.
- Uma aprovação que o repositório exige, ou outra das suas regras, cabe a uma pessoa: a linha di-lo, sem botão.

Um repositório sem remoto não tem pull request: **Integrar** leva o branch entregue para aquele de onde partiu, aqui, no seu computador. Entra tal como foi entregue, e nada é publicado.

- O que tiver sem commit fica como está. Se tiver alterações nos mesmos ficheiros, ou um merge a meio, não se toca em nada e a linha di-lo.
- Quando há primeiro algo a resolver, a linha tem também o comando para o integrar por si. Um branch que integre à mão também fecha a sua Spec, alguns minutos depois.

Um pull request integrado no GitHub também fecha a sua Spec, alguns minutos depois. **Retirar a entrega** fecha o pull request; o trabalho fica e a Spec aguarda, parada, para ser retomada.

Um pull request fechado no GitHub sem ser integrado para as suas Specs alguns minutos depois (**Pull request fechado**): relance-as para um novo pull request, ou descarte-as.
