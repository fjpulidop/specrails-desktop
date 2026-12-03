# Ambiente do projeto {#project-environment}

Alguns projetos precisam de uma credencial durante a execução, como `NODE_AUTH_TOKEN` para pacotes npm privados. Em **Definições do projeto → Ambiente**, adicione os **nomes** das variáveis de que os seus rails e loops precisam. O Specrails guarda apenas os nomes, nunca os valores.

## De onde vêm os valores

Quando uma execução começa, o Specrails lê cada nome configurado do ambiente com que foi iniciado. Se abrir o Specrails a partir da Dock ou do Finder, esse ambiente não inclui o que o seu perfil de shell exporta, por isso o Specrails também lê os nomes em falta da sua login shell (por exemplo `~/.zprofile` ou `~/.zshrc`). Mantenha a credencial real no perfil da shell, não no repositório.

A verificação corre em segundo plano quando o projeto abre, quando altera os nomes e periodicamente a partir daí, para que um perfil lento não atrase as suas execuções. Os valores ficam em memória apenas para esse projeto.

## Como ler os indicadores de estado

Cada nome guardado mostra um indicador:

| Indicador | O que significa | O que fazer |
|-----------|-----------------|-------------|
| **Herdada** | O Specrails foi iniciado com a variável. | Nada. |
| **Do login shell** | O Specrails leu-a da sua login shell. | Nada. |
| **Não definida** | A sua login shell não a exporta. | Adicione um `export` ao perfil da shell. |
| **Tempo do shell esgotado** | A sua login shell demorou demasiado a iniciar. | Acelere o perfil ou aumente `SPECRAILS_LOGIN_SHELL_TIMEOUT_MS` (predefinição de 10 segundos). |
| **Falha ao ler o shell** | O Specrails não conseguiu ler a sua login shell. | Corrija o perfil ou abra o Specrails a partir de um terminal. |

Passe o rato sobre um indicador para ver a explicação. Depois de corrigir o perfil, clique em **Verificar novamente**: não é preciso reiniciar o Specrails.

Se uma execução começar com um nome por resolver, o log mostra uma linha `[environment]` com a variável e o seu estado. A execução começa na mesma. O valor nunca aparece na aplicação, nos logs nem nas ferramentas MCP.

No Windows, o Specrails usa apenas o ambiente com que foi iniciado.
