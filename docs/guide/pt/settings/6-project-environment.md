# Dar às execuções o ambiente de que precisam {#project-environment}

Alguns projetos precisam de credenciais ou de ficheiros locais para compilar e testar, por exemplo um token para um registo privado de pacotes. As execuções trabalham em cópias separadas do seu código, por isso diga ao Specrails o que transmitir. Nunca faça commit de segredos para isto.

Tudo nesta página está em **Definições do projeto**.

## Indicar as variáveis

Em **Ambiente ▸ Ambiente dos worktrees**, acrescente os **nomes** das variáveis de que as suas execuções precisam e escolha **Guardar ambiente**. O Specrails guarda apenas os nomes. Quando uma execução começa, lê cada valor do seu computador. Uma app aberta a partir do Dock ou do Finder não vê as variáveis da sua shell, por isso o Specrails também procura no seu login shell. Guarde o valor real no perfil da sua shell.

| Estado | O que fazer |
| --- | --- |
| **Herdada** | Nada: a app foi iniciada com ela |
| **Do login shell** | Nada: o Specrails leu-a do seu login shell |
| **Não definida** | Acrescente um `export` para ela ao perfil da sua shell |
| **Tempo do shell esgotado**, **Falha ao ler o shell** | Acelere ou corrija o perfil, ou inicie o Specrails a partir de um terminal |

Depois de corrigir o perfil, escolha **Verificar novamente**. Uma execução com um nome em falta ainda assim começa, e o seu log diz qual. Os valores nunca são mostrados. No Windows, o Specrails usa apenas o ambiente com que foi iniciado.

## Copiar ficheiros .env para as execuções

Em **Ambiente ▸ Ficheiros de ambiente nas execuções**, **Copiar os ficheiros .env deste projeto para as execuções** copia os ficheiros `.env` ignorados de cada repositório para todas as execuções. Os agentes dessas execuções podem lê-los; nunca são enviados em commits nem mostrados nas revisões. Vem desligado por omissão.

## Escolher o que os agentes podem ver

**Ambiente ▸ Ambiente dos agentes** decide que variáveis os agentes do projeto recebem:

- **Herdar (predefinição)**: tudo com que o Specrails foi iniciado, mais os nomes que acrescentou.
- **Mínimo**: só o essencial, a sessão do fornecedor e os nomes que acrescentou. As credenciais de cloud ou de bases de dados, por exemplo, ficam de fora.

Uma alteração aplica-se aos agentes iniciados depois. Se uma ferramenta deixar de funcionar em Mínimo, acrescente o nome da sua variável.

## Fazer o trabalho pesado revezar {#work-slots}

Quando vários agentes compilam ou correm conjuntos de testes completos ao mesmo tempo, a máquina fica lenta para todos. **Ambiente ▸ Slots de execução** faz esse trabalho revezar. Está desativado até adicionar uma classe; **Adicionar a predefinição heavy** adiciona um slot partilhado por todos os projetos desta máquina.

Em cada classe, indique os **comandos** que a usam sempre (pelo nome do executável) e, se quiser, **linhas de comando** (`*` corresponde a qualquer texto). Os agentes, rails e loops do projeto iniciam-nos então com `sr-slot run <classe> -- <comando>`: espera enquanto todos os slots estiverem ocupados e mostra a sua posição na fila. O painel **Recursos da app** mostra quem ocupa cada slot e quem espera, e pode libertar um slot preso. É preciso um Core que suporte os slots; até lá nada muda.

## Propriedades Gradle para Android

Se testa uma app Android num dispositivo, **Ambiente ▸ Propriedades Gradle para Test in Mobile Device** passa um ficheiro de propriedades à compilação:

- **Automático (predefinição)** usa `properties/<flavor>.properties` quando o projeto o tem.
- **Um ficheiro** usa sempre o ficheiro que escolher.
- **Nenhum** não passa nada.

## Escolher o branch

**Branch ▸ Ramo de integração** é de onde os rails partem e para onde vão os seus pull requests. Deixe-o vazio para usar o branch predefinido do repositório. Com vários repositórios, defina o de cada um em **Geral ▸ Repositórios e pastas**.

## Definir as verificações

**Comandos de verificação** lista os comandos que têm de passar depois de o agente terminar, como os seus testes; o que falha volta ao agente. **Detetar verificações do projeto** preenche-os. Com a lista vazia, o arquiteto propõe verificações em cada execução. Veja também as [regras do projeto](7-existing-projects.md).

## Orientar o agente

- **Instruções do agente**: como o agente deve pensar e trabalhar neste projeto. Substituem as globais, escritas em **Definições ▸ Fornecedores de IA ▸ Agente de missão**.
- **Geral ▸ Pre-prompt de rail**: instruções adicionais só para as execuções do Implement.
- **Subagentes**: se as missões podem iniciar auxiliares que trabalham em paralelo. Cada um usa os seus próprios tokens.
- **Orçamento ▸ Limite de revisão**: quantas entregas podem esperar pela sua revisão antes de as novas execuções serem recusadas.
