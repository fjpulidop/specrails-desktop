# Saber o que guardar em cópia de segurança

O seu código e os registos do próprio Specrails ficam em sítios diferentes. O Git protege o seu código. Não protege as suas specs, por isso faça cópia de segurança de ambos.

## Onde está cada coisa

| O quê | Onde | No Git? |
| --- | --- | --- |
| O seu código | As pastas que adicionou | Sim |
| O registo escrito do que cada alteração tem de fazer (OpenSpec) | `openspec/` no seu repositório | Sim, quando faz commit dele |
| O seu backlog: todas as specs, com o seu estado e etiquetas | `~/.specrails/projects` | Não |
| Perfis de agentes, agentes personalizados e histórico de execuções | `~/.specrails/projects` | Não |
| Missões e definições da app | `~/.specrails` | Não |

O Specrails não altera o seu `.gitignore` nem deixa ficheiros seus no repositório.

> **Apagar `~/.specrails/projects` apaga as suas specs e os seus perfis.** O Git não tem cópia deles.

## Fazer uma cópia de segurança

1. Feche o Specrails, para que nada esteja a ser escrito.
2. Copie a pasta `~/.specrails` inteira para um sítio seguro. **Definições ▸ Sobre** mostra a localização exata da base de dados.

Para restaurar, feche o Specrails e volte a pôr a pasta no lugar. Guarde a cópia original até ter verificado os seus projetos. Não apague a pasta para resolver um erro de arranque: [comunique o problema](9-server-recovery-and-problem-reports.md).

## Antes de remover um projeto

Remover um projeto do Specrails nunca apaga o seu código, mas **apaga as specs, os perfis e o histórico do projeto**. Voltar a adicionar a pasta não os traz de volta. Faça primeiro uma cópia de segurança se puder precisar deles.

## Recuperar espaço em disco dos worktrees guardados {#retained-worktrees}

Cada execução de um rail trabalha no seu próprio worktree Git, uma cópia separada do seu código. Quando a execução fica resolvida, o Specrails remove essa cópia se nada se perder. Caso contrário, guarda-a.

**Definições ▸ Armazenamento ▸ Worktrees de execuções mantidos no disco** lista-os de todos os projetos, com o tamanho, há quanto tempo estão parados e porque foram mantidos:

1. Selecione os que estão marcados **Nada a perder** ou escolha **Selecionar todos sem nada a perder**.
2. Escolha **Remover**. Os branches são mantidos, a menos que escolha também **Eliminar também as branches que não contêm nada de novo**.

Não pode selecionar um worktree com alterações por confirmar ou com ficheiros que só existem nele.

**Ficheiros guardados fora de um PR**, no mesmo sítio, lista ficheiros que o Specrails não conseguiu confirmar como seus depois de uma execução. Põe-nos de lado em vez de os apagar. Veja-os e depois apague os de que não precisa.

## Encontrar uma definição

Prima **Cmd+K** (**Ctrl+K**) e escreva `/` para pesquisar todas as definições. Estas são as que nenhuma outra página explica:

- **Definições ▸ Fornecedores de IA ▸ Agente de missão**: as suas próprias instruções para todas as missões, se os agentes podem usar repositórios públicos do GitHub e onde os clonam.
- **Definições ▸ Fornecedores de IA ▸ Continuar execuções falhadas**: se o Specrails volta a tentar uma vez sozinho depois de uma falha que sabe corrigir.
- **Definições ▸ Fornecedores de IA ▸ Instalações lembradas**: as ferramentas que deixou as execuções instalarem no seu computador. Revogue uma para voltar a ser perguntado.
- **Definições ▸ Fornecedores de IA ▸ Conectores nas missões**: que conectores dos seus fornecedores as missões podem usar.
- **Definições ▸ Código ▸ Editor**: o editor que **Abrir no editor** usa.
- **Definições ▸ Webhooks**: envia uma mensagem para uma ferramenta como o Slack ou o Zapier quando um job termina ou falha, ou quando um limite diário é ultrapassado. Acrescente o endereço, escolha os eventos e experimente com **Enviar ping de teste**. Com um segredo de assinatura, o recetor pode verificar que uma mensagem vem de si.
