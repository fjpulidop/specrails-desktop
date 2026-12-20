# Diagnosticar um problema com evidências {#telemetry}

Um bom relatório de problema identifica a versão da aplicação, a operação afetada e a falha observável, sem expor dados do projeto que nada têm a ver com o caso.

## Registar o estado relevante

Anote o seu sistema operativo, a versão do Specrails, o fornecedor de IA, a missão ou a Spec, o passo que falhou e o erro exato. Se a app parecer vazia, veja primeiro a barra de estado: pode ter apenas perdido o servidor local, e os seus dados continuam lá.

Para uma Spec, anote o seu número, o seu estado e o que o seu painel diz em **Última verificação** e **O que o supervisor fez**. Mantenha o seu checkout e o seu ramo até a falha ser compreendida. Em problemas com o browser, diga se usou a app nativa ou a versão para browser.

## Guardar um relatório de problema

**Reportar um problema** guarda um ZIP no seu computador; nada é enviado. Abra-o em **Definições ▸ Sobre**, a partir do aviso depois de uma paragem do servidor, ou escrevendo *reportar um problema* na paleta de comandos. Antes de guardar, a janela lista todos os ficheiros e mostra o seu conteúdo. Veja [se o servidor local parar](9-server-recovery-and-problem-reports.md#report-a-problem).

## Registo de ações dos agentes

**Definições do projeto ▸ Auditoria de agentes ▸ Registo de ações dos agentes** guarda um registo do que os agentes leram, escreveram, executaram, chamaram via MCP ou foram buscar neste projeto, incluindo todas as ações que a [política de segurança dos agentes](../building/6-agent-safety-policy.md) bloqueou. Escolha quantos dias o guardar. O conteúdo dos ficheiros e os valores do ambiente nunca são guardados. Nada é enviado para lado nenhum.

## Partilhar um relatório delimitado

Retire credenciais, tokens de sessão e código-fonte alheio ao caso dos logs ou das capturas de ecrã. Envie os passos que reproduzem o problema e o que esperava, através do [gestor de issues](https://github.com/fjpulidop/specrails-desktop/issues) do projeto.
