# Dar aos agentes o ambiente de que precisam {#project-environment}

Alguns projetos precisam de credenciais ou de ficheiros locais para compilar e testar, por exemplo um token para um registo de pacotes privado. Uma Spec é construída numa cópia separada do seu código, por isso diga ao Specrails o que deve passar. Nunca faça commit de segredos para isto.

Tudo nesta página está em **Definições do projeto**.

## Indicar os nomes das variáveis

Em **Ambiente ▸ Variáveis de ambiente nas cópias das Specs**, adicione os **nomes** das variáveis de que os agentes precisam e escolha **Guardar ambiente**. O Specrails guarda apenas os nomes. Quando um agente arranca, lê cada valor do seu computador. Uma app aberta a partir do Dock ou do Finder não vê as variáveis da sua shell, por isso o Specrails procura também na sua shell de login. Mantenha o valor real no perfil da sua shell.

| Estado | O que fazer |
| --- | --- |
| **Herdada** | Nada: a app foi iniciada com ela |
| **Do login shell** | Nada: o Specrails leu-a da sua shell de login |
| **Não definida** | Adicione um `export` para ela no perfil da sua shell |
| **Tempo do shell esgotado**, **Falha ao ler o shell** | Acelere ou corrija o perfil, ou inicie o Specrails a partir de um terminal |

Depois de corrigir o perfil, escolha **Verificar novamente**. Os valores nunca são mostrados. No Windows, o Specrails usa apenas o ambiente com que foi iniciado.

## Ficheiros .env nas cópias das Specs

Em **Ambiente ▸ Ficheiros de ambiente nas cópias das Specs**, **Copiar os ficheiros .env deste projeto para as cópias das Specs** copia os ficheiros `.env` ignorados de cada repositório para a cópia de cada Spec. Os agentes aí podem lê-los; nunca entram num commit nem aparecem numa revisão. Vem desativado por predefinição.

## Escolher o que os agentes podem ver

**Ambiente ▸ Ambiente do agente** decide que variáveis recebem os agentes do projeto:

- **Herdar (predefinição)**: tudo aquilo com que o Specrails foi iniciado, mais os nomes que adicionou.
- **Mínimo**: só o básico, a sessão do fornecedor e os nomes que adicionou. As credenciais de cloud ou de bases de dados, por exemplo, ficam retidas.

Uma alteração aplica-se aos agentes iniciados depois. Se uma ferramenta deixar de funcionar em Mínimo, adicione o nome da sua variável.

## Deixar o trabalho pesado revezar-se {#work-slots}

Quando vários agentes compilam ou correm baterias de testes completas ao mesmo tempo, a máquina fica mais lenta para todos. **Ambiente ▸ Slots de execução** deixa esse trabalho revezar-se. Está desativado até adicionar uma classe; **Adicionar a predefinição heavy** adiciona um slot partilhado por todos os projetos nesta máquina.

Para cada classe, liste os **Comandos** que a ocupam sempre (pelo nome do executável) e, se quiser, **Linhas de comando** (`*` corresponde a qualquer texto). Os agentes do projeto executam-nos então como `sr-slot run <class> -- <command>`: espera enquanto todos os slots estão ocupados e mostra o seu lugar na fila. O painel **Recursos da app** mostra quem ocupa cada slot e quem espera, e pode libertar um slot que fique preso.

## Escolher o branch

**Branch ▸ Branch de integração** é onde o branch de uma Spec começa e para onde vai o seu pull request. Deixe-o vazio para usar o branch predefinido do repositório. Com vários repositórios, defina o de cada um em **Geral ▸ Repositórios e pastas**.

## Orientar o agente

- **Instruções do agente**: como o agente deve pensar e trabalhar neste projeto. Substituem as gerais da app, escritas em **Definições ▸ Fornecedores de IA ▸ Agente de missão**. O `CLAUDE.md` ou `AGENTS.md` do próprio projeto também é respeitado.
- **Comandos de verificação**: as verificações que validam uma Spec. Veja [as verificações e regras do seu projeto](7-existing-projects.md).
- **Subagentes**: se os agentes podem iniciar ajudantes que trabalham em paralelo. Cada um usa os seus próprios tokens.
- **Limites de gasto**: os limites diários, semanais e mensais do projeto. Veja [limites de gasto](../insights/1-spend-and-limits.md#daily-budget).
- **Regras ▸ Regras de um rail**: as regras com que começa cada Spec nova do projeto. Veja [regras e limites](../building/2-rules-and-limits.md).
