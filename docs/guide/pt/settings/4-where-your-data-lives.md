# Saber o que guardar em cópia de segurança

O seu código e os registos do próprio Specrails vivem em sítios diferentes. O Git protege o seu código. Não protege as suas Specs, por isso faça cópia de segurança de ambos.

## Onde está cada coisa

| O quê | Onde | No Git? |
| --- | --- | --- |
| O seu código | As pastas que adicionou | Sim |
| O trabalho numa Spec | O seu branch, e a sua cópia de trabalho enquanto é construída | Sim, depois de entregue |
| As suas Specs: cada uma com os seus critérios, decisões, provas e revisões | `~/.specrails/projects/<project>/specs` | Não |
| Missões e definições da app | `~/.specrails` | Não |
| Uma cópia dos projetos de um [perfil na nuvem](../cloud/1-profiles.md) | Specrails Cloud, cifrada | Não |

O Specrails não altera o seu `.gitignore` nem deixa ficheiros próprios no seu repositório.

> **Apagar `~/.specrails/projects` apaga as suas Specs.** O Git não tem cópia delas.

## Fazer uma cópia de segurança

1. Saia do Specrails, para que nada esteja a ser escrito.
2. Copie a pasta `~/.specrails` inteira para um sítio seguro. **Definições ▸ Sobre** mostra a localização exata da base de dados.

Se tem [perfis na nuvem](../cloud/1-profiles.md), essa cópia leva também as chaves deles: guarde-a onde mais ninguém a possa ler.

Para restaurar, saia do Specrails e volte a colocar a pasta no lugar. Guarde a cópia original até ter verificado os seus projetos. Não apague a pasta para resolver um erro de arranque: [reporte o problema](9-server-recovery-and-problem-reports.md) em vez disso.

Um [perfil na nuvem](../cloud/1-profiles.md) não é uma cópia de segurança: o que elimina num computador é eliminado em todos.

## Antes de remover um projeto

Remover um projeto do Specrails nunca apaga o seu código, mas **apaga as Specs e o histórico do projeto**. Voltar a adicionar a pasta não os recupera. Faça primeiro uma cópia de segurança se puder vir a precisar deles.

Se o projeto estiver num perfil na nuvem, a nuvem mantém as suas Specs e missões: pode [voltar a abri-lo aqui](../cloud/2-several-computers.md#open-projects).

## Espaço em disco

As cópias de trabalho de uma Spec são retiradas do disco sozinhas um dia depois de ser fechada ou descartada, sem perder nada. Veja [cópias de trabalho e portas](../building/5-checkouts-and-ports.md).

## Encontrar uma definição

Prima **Cmd+K** (**Ctrl+K**) e escreva `/` para pesquisar todas as definições. Estas são as que nenhuma outra página explica:

- **Definições ▸ Fornecedores de IA ▸ Agente de missão**: as suas próprias instruções para todas as missões, se os agentes podem usar repositórios públicos do GitHub e onde os clonam.
- **Definições ▸ Fornecedores de IA ▸ Conectores nas missões**: que conectores dos seus fornecedores as missões podem usar.
- **Definições ▸ Webhooks**: avisar outras ferramentas quando uma Spec muda de estado. Veja [webhooks](../integrations/6-webhooks.md).
