# O seu telemóvel através da nuvem {#cloud-phone}

Com os seus projetos num [perfil na nuvem](1-profiles.md), o Specrails Companion lê-os mesmo com todos os computadores desligados, e, mesmo com a app fechada, avisa-o quando um agente precisa de si. Basta entrar com a sua conta: não há nada para emparelhar, nem precisa de estar na mesma rede Wi-Fi.

## Entrar {#sign-in}

1. No telemóvel, abra [companion.specrails.dev](https://companion.specrails.dev).
2. **Num iPhone ou iPad, adicione primeiro a app ao ecrã principal**: toque em Partilhar, escolha **Adicionar ao ecrã principal** e continue a partir do novo ícone. Um separador do navegador esquece o que guarda ao fim de uma semana sem visitas, e não recebe notificações.
3. Escolha **Entrar com o GitHub**, com a conta que os seus computadores usam. O telemóvel mostra umas letras para cada um dos seus computadores.
4. Num computador, abra **Definições ▸ Perfis**. Em **Um telemóvel quer entrar**, escolha **Deixar entrar…**. Também mostra umas letras.
5. Se forem as mesmas, escolha **São as mesmas** no telemóvel e depois **São as mesmas: deixar entrar** no computador. Se não forem, não continue: alguém pode estar no meio.
6. Deixe o Specrails aberto nesse computador até os seus projetos aparecerem no telemóvel.

A partir daí, o telemóvel pode ler todos os projetos e todas as missões de todos os seus perfis.

## O que pode fazer a partir do telemóvel

Lê os seus projetos com as suas Specs, cadeias e missões, e vê o que espera por si em cada um e o que foi gasto, tal como os seus computadores os deixaram da última vez. Se ficar sem ligação com a app aberta, continua a ver a última cópia e de quando é. Se a abrir sem ligação, não mostra nada até haver uma.

O telemóvel também pode pedir coisas a um computador, se o permitir nesse computador. Ative **Deixar que peça coisas a este computador** ao deixar entrar o telemóvel ou, mais tarde, permita-o em **Pedidos dos seus computadores e telemóveis**. Pode pedir [o mesmo que outro computador](3-ask-another-computer.md#what-you-can-ask), e se esse computador estiver desligado, o que pedir espera por ele até uma hora. Um lançamento é interrompido se esse computador ainda não tiver aceitado os comandos do projeto: aceite-os lá. **O que pediu**, nas definições da app, diz como correu cada coisa.

Enquanto estiver ligado um computador que aceite pedidos deste telemóvel, também pode escrever ou editar uma Spec, começar uma missão e escolher [em que computador](2-several-computers.md#continue-here) continua. Deixar entrar ou retirar um computador e eliminar a conta faz-se num computador. Também pode [emparelhar o telemóvel com um](../integrations/4-mobile-companion.md) e trabalhar diretamente com ele.

Enquanto a app está aberta e um desses computadores está ligado, os dois encontram-se pela nuvem e depois falam diretamente, por uma ligação cifrada. O que pedes é respondido logo, vês o agente enquanto escreve e a app diz **Ao vivo**. Se as vossas redes não o permitirem, ou se a ligação cair, tudo continua pela nuvem, um pouco mais devagar. Para se encontrarem, cada um pergunta a um servidor público da Cloudflare que endereço de internet tem: nada teu passa por esse servidor.

## Ativar as notificações {#notices}

Na app, vá a **Definições ▸ Nuvem ▸ Notificações** e escolha **Ativar as notificações**. O telemóvel pede-lhe que as permita.

| Notificação | Quando chega |
| --- | --- |
| **Um agente está à sua espera** | Pede-lhe que escolha, faz-lhe uma pergunta antes da Spec seguinte de um plano, quer alterar um critério, tem trabalho pronto que aguarda a sua aprovação, ou precisa de algo que só você pode fazer |
| **O seu agente respondeu-lhe** | O agente a quem escreveu a partir deste telemóvel terminou a resposta |
| **Uma Spec parou** | Uma regra ou uma falha parou-a. Não chega quando é você a pará-la |
| **Uma Spec está pronta**, **Uma cadeia está pronta** | Foi construída sozinha, está entregue e as suas verificações passam, ou não tem nenhuma. Uma cadeia avisa uma só vez, no fim |
| **Uma Spec terminou sem passar nas suas verificações** | Está entregue, mas o seu limite esgotou-se, ou o Specrails falhou uma e outra vez, e as suas verificações falham |
| **Uma Spec esgotou o seu limite depois da entrega** | Está entregue, mas o seu limite esgotou-se, ou o Specrails falhou uma e outra vez, antes de se saber se as suas verificações passam. Se ainda estavam a decorrer, outra notificação diz-lhe como terminam |
| **Um computador foi retirado** | Retirou um dos seus computadores. Abra a app: até lá, esse computador ainda pode enviar notificações a este telemóvel |

Toque numa notificação para ir para a missão, a Spec ou a cadeia de que ela fala. Se o computador que a tem aceitar pedidos deste telemóvel, pode decidir lá; se não, só a pode ler. Se houver mais de três ao mesmo tempo, chegam como uma só, que abre **Precisa de si**.

O que não lhe pede nada também está lá. Em **Novidades**, esse ecrã guarda durante um dia as Specs e as cadeias que os seus agentes terminaram sozinhos, e o que responderam ao que escreveu neste telemóvel, mesmo com as notificações desativadas.

Se a app estava aberta em segundo plano, é possível que um iPhone só a traga para a frente, tal como a deixou. Nesse caso, é a própria app que lhe diz o que ainda não viu. Assim que o faz, as notificações saem do ecrã do telemóvel.

No ecrã onde as ativa:

- **O que dizem.** No início chegam **Sem nomes**: não dizem de que projeto ou Spec se trata, porque o telemóvel as mostra com o ecrã bloqueado. **Com nomes**, já dizem.
- **Quem as envia.** Desative o interruptor dos computadores de que não quer receber nenhuma.
- **Enviar-me um teste** verifica se chegam.

## Quando não chega nenhuma notificação {#no-notices}

- **São os seus computadores que as enviam.** Um que esteja desligado, em suspensão, com o Specrails fechado ou que não consiga chegar ao Specrails Cloud não envia nada.
- **Não comparou as letras com esse computador.** Ao deixar entrar o telemóvel, compara-as com um. Para que outro envie notificações, ou aceite pedidos, escolha **Comparar letras…** em **Definições ▸ Perfis** desse outro.
- **Estão desligadas nesse computador.** Lá, **Enviar notificações a este telemóvel** tem de estar ligado, em **Definições ▸ Perfis**.
- **Alguns projetos não enviam nenhuma**: os de **Local** e os que desligou em **Definições ▸ Notificações** nesse computador.
- **É de antes.** Não avisam do que já estava à espera quando as ativou, do que aconteceu há mais de seis horas nem do que espera há mais de um dia.
- **Tem a app à sua frente.** É ela que lhe diz o que há de novo. Logo depois de guardar o telemóvel, uma notificação pode demorar pouco mais de um minuto.
- **Respondeu antes.** Aquilo a que se pode responder no computador espera um minuto antes de chegar ao telemóvel.
- **Uma pergunta que o agente faz por palavras suas**, sem opções para escolher, só avisa se lhe tinha escrito a partir deste telemóvel.
- **Não abre a app há algum tempo.** Ao fim de cerca de seis semanas, deixam de chegar. O ecrã diz até que dia chegam.
- **Um iPhone mais antigo.** Precisam do iOS 16.4 ou posterior.

## Bom saber

- **Para entrar há um só endereço**, companion.specrails.dev. A app em specrails.dev/companion-app é para emparelhar.
- **As duas formas funcionam ao mesmo tempo.** Também pode emparelhar este telemóvel com um computador. A app mostra uma de cada vez, primeiro a ligação direta. Para ver a cópia da nuvem, escolha **Ler a partir da nuvem** em **Definições ▸ Nuvem**.
- **Quando mudam as chaves de um perfil**, a app não mostra nada dele até que um dos seus computadores, com o Specrails aberto, o prepare de novo.
- **Terminar sessão**, nas definições da app, apaga do telemóvel tudo o que é da nuvem. Os seus projetos ficam onde estavam.
- **Se perder o telemóvel, [retire-o](5-keys-and-account.md#remove).** Quem o tiver desbloqueado pode ler os seus projetos e pedir coisas aos computadores que aceitam os pedidos dele.
