# Política de segurança dos agentes {#agent-safety-policy}

Os agentes de rails, loops e missões trabalham sem lhe perguntar nada antes de cada comando. Isso torna-os rápidos, mas algumas ações são demasiado arriscadas para ficarem a cargo do agente. O Specrails verifica cada chamada de ferramenta de um agente **Claude** contra uma lista curta de proibições, antes da execução, e bloqueia as que constam da lista.

## O que é bloqueado e porquê

| Bloqueado | Porquê |
|---|---|
| **Push forçado** (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | Reescreve o histórico partilhado. |
| **Push para o branch de integração** (branch predefinido do projeto, `main` ou `master`) | O trabalho só chega lá através de um pull request a que uma pessoa faz merge. |
| **Eliminação de um branch remoto** | Os branches são limpos com a entrega, não pelo agente. |
| **`git reset --hard` fora do branch do run** | Permitido no branch do run, dentro do run; em qualquer outro lado pode destruir o trabalho de alguém. |
| **Eliminação de branches** protegidos, do próprio run ou fora do run | Pelo mesmo motivo. |
| **Merge de um pull request** (`gh pr merge`) | Quem decide o que entra é o utilizador. |
| **Eliminações recursivas fora do run** (`rm -rf`, `rimraf`, `find -delete`, `git clean -f`) | Só o worktree do run e as pastas temporárias podem ser esvaziados. Uma eliminação cujo alvo não é possível determinar (`rm -rf "$DIR"`, `xargs rm -rf`) também é bloqueada. |
| **Ler ou escrever credenciais**: `~/.ssh`, `~/.aws`, `~/.gnupg`, porta-chaves e o cofre de segredos do Specrails | Os agentes nunca precisam das suas chaves. |
| **Alterar os ficheiros da própria política** | Para que um agente não a possa desativar. |

Tudo o resto funciona como antes.

## O que vê

- O agente recebe o motivo e continua sem essa ação, ou explica de que precisa.
- O log do run ou a missão mostra uma linha **Bloqueado pela política do Specrails** com a regra e o motivo.
- A [auditoria de ações dos agentes](3-reviewing-a-delivery.md) regista cada bloqueio (origem `policy-hook`) ao lado da ação tentada.

## Onde se aplica

- Rails isolados, loops e sessões de Intent (cada um no seu próprio worktree) e missões.
- **Só Claude.** O Codex não tem um equivalente que o Specrails possa instalar sem alterar a sua própria configuração do Codex; nos runs do Codex, o Specrails continua a verificar o branch e a entrega depois de cada turno.
- Os runs que trabalham diretamente na pasta do seu projeto (sem isolamento) não estão abrangidos: o Specrails nunca escreve na sua própria cópia.
- macOS e Linux. No Windows a política ainda não é instalada.

## Bom saber

- É uma proteção, não uma sandbox. Trava os comandos destrutivos comuns; não torna seguro um agente hostil.
- Se a própria verificação falhar, a chamada prossegue, a menos que pareça algo da lista: nesse caso é bloqueada. Uma verificação avariada nunca para todos os agentes.
- Para a desativar numa emergência, inicie o Specrails com `SPECRAILS_AGENT_POLICY_HOOK=false`.
