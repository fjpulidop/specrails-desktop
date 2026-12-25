# Adicionar um projeto e os seus repositórios

Um projeto é um produto com um só conjunto partilhado de Specs. Pode ter um repositório, vários repositórios ou pastas extra usadas só como contexto.

## Escolher como começar

Escolha **Adicionar projeto** na barra lateral. O Specrails pergunta como quer começar:

| Opção | Use-a quando |
| --- | --- |
| **Projeto existente** | O código já está no seu computador ou no GitHub |
| **Projeto novo** | Só tem uma ideia |
| **Falar sobre isto numa missão** | Não tem a certeza de que repositórios precisa. Diga ao agente o seu objetivo: ele encontra os repositórios que servem, ou cria um, e configura o projeto consigo |

Um projeto que já está num perfil na nuvem não se volta a adicionar: [abra-o a partir do seu perfil](../cloud/2-several-computers.md#open-projects), e as suas Specs e missões vêm com ele.

## Adicionar um projeto existente

1. Em **Caminho do projeto**, escolha a pasta com o seu código. Para o obter do GitHub, escolha **Clonar do GitHub** e indique o repositório e uma pasta nova para ele. A clonagem usa as credenciais Git do seu computador.
2. Dê-lhe um **Nome a apresentar**, se quiser. Caso contrário, o Specrails usa o nome da pasta.
3. Se o produto tiver mais de uma pasta, abra **Configuração multirrepositório** e adicione as outras.
4. Escolha **Adicionar projeto**.

O Specrails verifica primeiro as ferramentas necessárias. Se faltar algo essencial, o botão fica desativado e **Mais informações** mostra como o instalar.

O projeto aparece logo na barra lateral, e as missões funcionam de imediato. Se a preparação do projeto falhar, a sua linha diz **Falha na preparação do espaço de trabalho — clique para tentar de novo**.

Adicionar um projeto não altera o seu repositório. O Specrails guarda os seus próprios ficheiros fora dele; veja [onde ficam os seus dados](../settings/4-where-your-data-lives.md).

## Começar um projeto novo

Escolha **Projeto novo**, dê-lhe um **Nome**, escolha **Onde criá-lo** e, se quiser, escreva **O que queres construir?**. **Criar projeto** cria um repositório Git vazio, adiciona-o como projeto e abre nele uma missão com a sua ideia como primeira mensagem. A partir daí define com o agente o que construir. Se o agente planear vários passos, o plano pode tornar-se uma [cadeia](../building/4-chains.md) de Specs.

## Alterá-lo mais tarde

Abra **Definições do projeto ▸ Geral ▸ Repositórios e pastas** para adicionar, editar ou desligar pastas e escolher o ramo de integração de cada repositório. Uma pasta sem Git é **Apenas contexto**: os agentes podem lê-la, mas nenhuma Spec a pode alterar.

## Vários projetos no mesmo repositório

Pode adicionar um repositório que outro projeto já usa. Os projetos são independentes: cada um tem as suas Specs, missões e definições. Só o código é partilhado. Remover um projeto deixa os outros intactos.

A seguir: [orientar-se na app](5-the-dashboard-tour.md) e [a sua primeira missão](../missions/1-first-mission.md).
