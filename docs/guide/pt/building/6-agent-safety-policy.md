# A política de segurança dos agentes

Os agentes que constroem uma Spec, e os agentes nas missões, trabalham sem lhe perguntar antes de cada comando. Algumas ações são demasiado arriscadas para ficarem nas mãos deles, por isso o Specrails verifica cada chamada de ferramenta de um agente Claude contra uma lista curta de recusas antes de ela correr.

## O que é bloqueado

| Bloqueado | Porquê |
| --- | --- |
| Push forçado (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Reescreve o histórico partilhado |
| Push para o branch de integração | O trabalho só lá chega através de um pull request que uma pessoa integra |
| Apagar um branch remoto, ou branches protegidos e branches que não sejam o da própria Spec | Os branches pertencem à sua Spec |
| `git reset --hard` fora do branch da própria Spec | Pode destruir o trabalho de outra pessoa |
| Integrar um pull request | É você que decide o que é integrado |
| Eliminações recursivas fora do checkout e das pastas temporárias da Spec, ou com um alvo que não se pode determinar | Só os ficheiros da própria Spec podem ser apagados |
| Ler ou escrever credenciais como `~/.ssh`, `~/.aws`, porta-chaves e o armazenamento de segredos do Specrails | Os agentes nunca precisam das suas chaves |
| Alterar os ficheiros da própria política | Para que um agente não a possa desativar |

Tudo o resto corre como antes.

## Processos que ficam a correr

Enquanto constrói uma Spec, um agente que inicia algo que fica a correr (o servidor da sua app, um watcher) a partir da sua própria shell, posto em segundo plano com `nohup`, `setsid`, `disown` ou um `&` final, é recusado e recebe a indicação de o iniciar através do Specrails. Passa então a aparecer em **Processos**, na missão, com o seu log e a opção de o parar: veja [processos em segundo plano](../insights/4-background-processes.md). O trabalho em paralelo pelo qual o mesmo comando espera, e um servidor que o próprio comando inicia e para, avançam normalmente.

## O que vê

O agente recebe o motivo e continua sem essa ação, ou explica de que precisa. A conversa mostra uma linha **Bloqueado pela política do Specrails** com a regra e o motivo, e a auditoria das ações dos agentes regista cada recusa (veja [diagnosticar um problema com evidências](../settings/3-telemetry-and-diagnostics.md)).

## Onde se aplica

- Agentes que constroem uma Spec, cada um no seu próprio checkout, e missões.
- Apenas agentes Claude. Com outros fornecedores, o Specrails vê o comando enquanto corre e para o trabalho; o branch e a entrega são sempre feitos pelo Specrails, não pelo agente.
- macOS e Linux; a política ainda não é instalada no Windows.

Isto é uma barreira de proteção, não uma sandbox: trava comandos destrutivos comuns, mas não torna seguro um agente hostil. Se a própria verificação falhar, uma chamada que pareça algo da lista continua bloqueada; as outras chamadas avançam. Continue a ler a [entrega](3-verification-review-and-delivery.md) antes de a integrar. As [regras de um rail](2-rules-and-limits.md) acrescentam os seus próprios limites por cima.
