# Verificação, revisão e entrega

Uma Spec está feita quando o Specrails aceita a sua entrega, não quando o agente o diz. Entregar passa pela mesma porta, em direto ou sozinho, e para no primeiro passo que falha, dizendo exatamente o que falta.

1. **Cada critério tem a sua prova**, ou uma nota quando cabe a si julgá-lo.
2. **Uma verificação completa** do conteúdo atual passa, sem falhas novas.
3. **Uma revisão independente** face à Spec aprova-a.
4. **Uma entrega limpa**: o Specrails faz commit do trabalho, faz push do ramo e abre um pull request em rascunho.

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

A revisão só acontece sobre conteúdo que passa nas suas verificações. Outro agente, que não pode alterar nada, lê a Spec com as suas emendas e decisões, o diff, a verificação e a prova de cada critério. Usa o modelo que o projeto escolhe para as revisões; por omissão, o fornecedor e o modelo da conversa que constrói a Spec.

Responde com constatações (`R1`, `R2`…), cada uma ligada a um critério, a uma restrição, a algo que ninguém pediu ou a um defeito, e cada uma marcada como **Bloqueia** ou **Nota**. Também verifica que cada prova demonstra mesmo o seu critério, que nenhuma emenda baixa o que foi pedido, e o que a alteração tocou fora da Spec, como testes existentes que alterou ou removeu.

Há uma revisão completa e depois até duas rondas de revisão que olham só para o que mudou e para as constatações anteriores. As notas nunca travam a entrega; vão para o pull request. Se as revisões se esgotarem e uma constatação ainda bloquear:

- **Em direto**, escolhe você: **Entregar com as constatações à vista**, ou continuar a trabalhar com o agente.
- **Sozinho**, o rail entrega o rascunho com as constatações listadas no topo.

## Entrega

Entregar faz commit só do trabalho (nenhum dos ficheiros próprios do Specrails), faz push do ramo da Spec e abre um pull request em rascunho em cada repositório. O Specrails escreve a descrição a partir da Spec: cada critério com a sua prova, decisões, emendas, reparações fora da Spec, o que já falhava, o que só passou à segunda tentativa e o que fica para você ver.

- Um repositório sem remoto é entregue no seu ramo local, e a Spec diz qual.
- Entregar de novo depois de mais trabalho acrescenta commits ao mesmo pull request. O histórico nunca é reescrito.
- Depois de uma entrega construída sozinha, o rail vigia as verificações do pull request e corrige-as, ou um conflito com o ramo base, dentro do mesmo limite. Quando as verificações passam, o rail termina.

O Specrails nunca integra um pull request: quem o faz é você ou os seus revisores. Quando é integrado, a Spec fecha-se sozinha. **Retirar a entrega** fecha o pull request; o trabalho fica e a Spec aguarda, parada, para ser retomada.
