# Por dentro de uma Spec

Uma Spec guardada conserva o que foi acordado e, à medida que é construída, tudo o que lhe aconteceu. Nada do que veio antes é reescrito: os factos novos são acrescentados.

## O que contém

- **O que foi acordado**: título, resultado, critérios e como se comprova cada um, as suas respostas, o que se decidiu ao defini-la, problema, restrições, o que fica fora do âmbito e, com vários repositórios, onde é construída. Se disse que sim na conversa, também as suas palavras. Veja [do Intent à Spec](../missions/2-from-intent-to-spec.md).
- **Decisões**: o que o agente decidiu e a Spec não dizia, cada uma com o seu motivo (`D1`, `D2`…). Quando uma toma o lugar de outra anterior, a anterior fica riscada, junto da que a substituiu.
- **Emendas**: um critério acrescentado, alterado ou retirado, com o seu motivo. O que você pede entra de imediato, com as suas palavras. O que o agente propõe em direto espera que o aceite ou rejeite; sozinho, aplica a emenda e regista-a.
- **Provas**: como se demonstra cada critério, um teste ou alguma evidência, ou uma nota para você julgar.
- **Verificações e revisões**: a última execução das verificações do projeto e todas as constatações da revisão.
- **As regras** sob as quais é construída, e quanto já trabalhou e gastou.
- **A entrega**: o seu pull request, ou o branch local.

## O painel da Spec

Na conversa que a constrói, a linha por cima da caixa de mensagem abre o **painel da Spec**: o mesmo quadro da situação que o agente vê.

- Cada critério e o seu estado: **Sem prova**, **Com prova**, **Verificado no conteúdo atual**, **Cabe-lhe julgar**, ou **Retirado** por uma emenda.
- **O que falta para entregar**: critérios sem prova, emendas à sua espera, constatações que bloqueiam, conteúdo não verificado ou não revisto.
- **Última verificação**, **Revisão**, **Decisões e emendas**, **Regras e limite** e **O que o supervisor fez**.
- **À sua espera**, no topo: uma linha por cada coisa que tem de decidir.

## O que pode fazer com ela

**Mais ações** no painel ou no seu documento:

| Ação | O que faz |
| --- | --- |
| **Abrir a conversa da Spec** | Vai para a missão que a constrói |
| **Alterar as regras** | O limite e as outras [regras](../building/2-rules-and-limits.md) desta Spec |
| **Adicionar a uma cadeia…** | Constrói-a depois de outras, no mesmo branch. Veja [as cadeias](../building/4-chains.md) |
| **Fechá-la** | O seu trabalho está integrado: não lhe acontecerá mais nada |
| **Retirar a entrega** | Fecha o seu pull request. O trabalho fica e a Spec aguarda, parada |
| **Descartar** | Põe a Spec de lado. O seu trabalho fica onde está, e pode ser restaurada |
| **Restaurar** | Traz de volta uma Spec descartada |

Uma Spec entregue oferece **Integrar** assim que o GitHub aceita o seu pull request, e fecha-se logo que este é integrado; quando algo o trava, pode pedir ao seu agente que o corrija. Veja [a integração](../building/3-verification-review-and-delivery.md#merging).

Um dia depois de uma Spec ser fechada ou descartada, a sua cópia de trabalho é retirada do disco; tudo o que não estava num commit é primeiro guardado à parte num branch. Restaurar a Spec e construí-la de novo volta a montá-la. Veja [cópias de trabalho e portas](../building/5-checkouts-and-ports.md).

## O seu histórico

No fim do painel, **Histórico** mostra o que mudou na Spec, do mais recente para o mais antigo: quem o fez, de onde, em qual dos seus computadores e o quê. Começa na primeira alteração feita com esta versão do Specrails.

**Ver esta versão** mostra o que a Spec dizia então ao lado do que diz agora. **Trazê-la de volta** faz uma alteração nova, sua, e nada se perde: um Intent volta inteiro; uma Spec guardada, só nos seus critérios, e não enquanto está a ser construída. O que se passou com o trabalho (estado, provas, revisões, regras, entrega) nunca volta. **Criar um Intent novo** começa outro a partir dessa versão; é o que oferece uma Spec fechada ou descartada.

Se algo foi colado por engano, **Esquecer esta versão** apaga o que dizia, e **Apagar o histórico** apaga tudo. Uma emenda conserva o texto que substituiu, e isso faz parte da Spec, não do seu histórico.

Num [perfil na nuvem](../cloud/2-several-computers.md), uma cópia que outro computador já transferiu e nunca atualiza fica fora de alcance: se lá estava uma palavra-passe, mude-a.

## Onde fica guardada

Cada Spec é uma pasta em `~/.specrails/projects/<project>/specs/`, com o seu Markdown e as suas evidências. Não está no seu repositório. Veja [onde ficam os seus dados](../settings/4-where-your-data-lives.md).
