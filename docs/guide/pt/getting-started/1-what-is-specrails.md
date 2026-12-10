# O que é o Specrails

O Specrails é uma app que transforma uma ideia de software numa spec precisa, numa implementação e numa entrega que pode rever. Começa na Missão, onde trabalha a conversar com um agente. O Quadro mostra o mesmo projeto como specs e rails. Veja [Missão e Quadro](5-the-dashboard-tour.md).

## O primeiro percurso

1. Instale a app e inicie sessão num fornecedor de IA.
2. Experimente o [projeto de exemplo](3-try-the-sample-project.md), [adicione o seu projeto](4-adding-your-first-project.md) ou [crie um produto novo](8-create-a-new-product.md) a partir de uma ideia.
3. Abra uma missão e descreva o problema. O agente acorda consigo um [intent](../missions/6-intent-mode.md) antes de escrever uma spec.
4. Explore a alteração com o agente, ou delegue a spec num rail e acompanhe as evidências.
5. Reveja cada repositório afetado antes de aceitar a respetiva entrega.

Uma missão pode explorar, inspecionar ficheiros, operar o browser e supervisionar processos, além de implementar. Uma spec regista o que tem de mudar; um loop define como o trabalho avança. São decisões separadas.

## O que corre onde

O Specrails é uma única app. O Desktop inclui o seu motor, o **Specrails Core**: quando adiciona um projeto, o Desktop usa o Core para preparar os ficheiros de fluxo de trabalho de que o seu fornecedor precisa, e o loop Implement integrado usa o Core para planear, desenvolver, verificar e rever a alteração antes de devolver o resultado ao Desktop. O Desktop trata de tudo o resto: missões, Quadro, worktrees, commits, pull requests e histórico.

O Desktop e o Core trabalham através de uma CLI de programação que instala e em que inicia sessão (como o Claude Code ou o Codex CLI), ou através de um motor local compatível com a OpenAI que ligue. Ter o histórico do projeto local não significa que as chamadas aos modelos fiquem no seu computador: as chamadas aos fornecedores e as integrações configuradas podem enviar contexto e gerar custos.

## O Core vem dentro do Desktop

O Core não é um produto à parte. Não o instala, não o executa num terminal nem o adiciona aos seus repositórios. O Desktop inclui uma versão testada; **Definições ▸ Atualizações ▸ Specrails Core** mostra a versão em uso e aplica as atualizações do Core a todos os projetos. Veja as [atualizações](../settings/5-updates.md).

Este guia descreve o fluxo de trabalho atual do produto. Se faltar algum controlo, verifique a versão instalada e as [notas de versão](https://github.com/fjpulidop/specrails-desktop/releases).

Continue com a [instalação](2-installing-and-first-run.md) ou com a [primeira missão](../missions/1-first-mission.md).
