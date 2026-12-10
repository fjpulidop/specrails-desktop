# Adicionar um projeto e os seus repositórios

Um projeto é um produto com um só backlog partilhado. Pode ter um repositório, vários repositórios ou pastas adicionais usadas apenas como contexto.

## Escolher como começar

Escolha **Adicionar projeto** na barra lateral. O Specrails pergunta como quer começar:

| Opção | Use quando |
| --- | --- |
| **Projeto existente** | O código já está no seu computador ou no GitHub |
| **Novo projeto** | Só tem uma ideia. Veja [criar um produto novo](8-create-a-new-product.md) |
| **Falar sobre isto numa missão** | Não tem a certeza de que repositórios precisa. Diga o seu objetivo ao agente: ele encontra os repositórios adequados, ou cria um, e configura o projeto consigo |

## Adicionar um projeto existente

1. Em **Caminho do projeto**, escolha a pasta com o seu código. Para o obter do GitHub, escolha **Clonar do GitHub** e indique o repositório e uma pasta nova para ele. A clonagem usa as credenciais Git do seu computador.
2. Se quiser, dê-lhe um **Nome a apresentar**. Caso contrário, o Specrails usa o nome da pasta.
3. Se o produto tiver mais do que uma pasta, abra **Configuração multirrepositório** e adicione as outras.
4. Escolha **Adicionar projeto**.

O Specrails verifica primeiro as ferramentas necessárias. Se faltar algo essencial, o botão fica desativado e **Mais informações** mostra como o instalar.

O projeto aparece logo na barra lateral e as missões, o Intent e as specs funcionam de imediato. Em segundo plano, o Specrails prepara os seus próprios ficheiros para o projeto. Se isso falhar, a linha do projeto mostra **Falha ao preparar o workspace — clique para tentar novamente**.

Adicionar um projeto não altera o seu repositório. O Specrails guarda os seus ficheiros na sua própria pasta; veja [onde ficam os seus dados](../settings/4-where-your-data-lives.md).

## Alterar mais tarde

Abra **Definições do projeto ▸ Geral ▸ Repositórios e pastas** para adicionar, editar ou desassociar pastas e escolher o branch de integração de cada repositório. Uma pasta sem Git é **Apenas contexto**: os agentes podem lê-la, mas uma execução não pode entregar alterações nela.

## Selecionar o que uma spec pode alterar

Uma spec sem seleção altera o repositório principal. Selecione todos os repositórios de que uma alteração precisa antes de a lançar. Veja [vários repositórios](6-multiple-repositories.md).

## Vários projetos sobre um repositório

Pode adicionar um repositório que outro projeto já usa. Os projetos são independentes: cada um tem as suas próprias specs, execuções e definições. Só o código é partilhado. Remover um projeto deixa os outros intactos.

A seguir: [oriente-se na app](5-the-dashboard-tour.md) e [a sua primeira missão](../missions/1-first-mission.md).
