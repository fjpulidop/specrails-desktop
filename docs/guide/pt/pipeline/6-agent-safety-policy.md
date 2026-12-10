# A política de segurança dos agentes

Os agentes em rails, loops, sessões Intent e missões trabalham sem lhe perguntar antes de cada comando. Algumas ações são demasiado arriscadas para ficarem nas mãos deles, por isso o Specrails verifica cada chamada de ferramenta de um agente Claude contra uma lista curta de recusas antes de ela correr.

## O que é bloqueado

| Bloqueado | Porquê |
| --- | --- |
| Push forçado (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Reescreve o histórico partilhado |
| Push para o branch de integração | O trabalho só lá chega através de um pull request que uma pessoa integra |
| Apagar um branch remoto, ou branches protegidos e branches fora da execução | Os branches são limpos com a entrega |
| `git reset --hard` fora do branch da própria execução | Pode destruir o trabalho de outra pessoa |
| Integrar um pull request | É o utilizador que decide o que é integrado |
| Eliminações recursivas fora do worktree e das pastas temporárias da execução, ou com um alvo que não se pode determinar | Só os ficheiros da própria execução podem ser apagados |
| Ler ou escrever credenciais como `~/.ssh`, `~/.aws`, porta-chaves e o armazenamento de segredos do Specrails | Os agentes nunca precisam das suas chaves |
| Alterar os ficheiros da própria política | Para que um agente não a possa desativar |

Tudo o resto corre como antes.

## O que vê

O agente recebe o motivo e continua sem essa ação, ou explica de que precisa. O log da execução ou a missão mostra uma linha **Bloqueado pela política do Specrails** com a regra e o motivo, e a auditoria das ações dos agentes regista cada recusa.

## Onde se aplica

- Rails, loops e sessões Intent isolados, cada um no seu próprio worktree, e missões.
- Apenas agentes Claude. Nas execuções com Codex, o Specrails continua a verificar o branch e a entrega depois de cada turno.
- macOS e Linux; a política ainda não é instalada no Windows.
- As execuções que trabalham diretamente na pasta do seu projeto em vez de num worktree não estão abrangidas.

Isto é uma barreira de proteção, não uma sandbox: trava comandos destrutivos comuns, mas não torna seguro um agente hostil. Se a própria verificação falhar, uma chamada que pareça algo da lista continua bloqueada; as outras chamadas avançam. Continue a rever a [entrega](../missions/3-review-and-delivery.md) antes de a aceitar.
