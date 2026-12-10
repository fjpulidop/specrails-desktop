# Diagnosticar um problema com evidências {#telemetry}

Um bom relatório de problema identifica a versão da aplicação, a operação afetada e a falha observável, sem expor dados do projeto que nada têm a ver com o caso.

## Registar o estado relevante

Anote o seu sistema operativo, a versão do Specrails, o fornecedor de IA, a execução ou a missão, o passo que falhou e o erro exato. Se a app parecer vazia, veja primeiro a barra de estado: pode ter apenas perdido o servidor local, e os seus dados continuam lá.

Em problemas de entrega, identifique o repositório, o branch e a ação. Preserve as alterações locais e os worktrees até a falha ser compreendida. Em problemas com o browser, diga se usou a app nativa ou a versão para browser.

## Guardar um relatório de problema

**Reportar um problema** guarda um ZIP no seu computador; nada é enviado. Abra-o em **Definições ▸ Sobre**, a partir do aviso depois de uma paragem do servidor, ou escrevendo *reportar um problema* na paleta de comandos. Antes de guardar, a janela lista todos os ficheiros e mostra o seu conteúdo: versões e sistema operativo, definições da app sem segredos, logs do servidor, paragens inesperadas e momentos em que a app deixou de responder. Tokens, chaves, palavras-passe e credenciais em URLs são ocultados e a sua pasta pessoal aparece como `~`, mas leia os ficheiros antes de os partilhar: o nome de um projeto ou de um ficheiro ainda pode aparecer.

## Se o servidor local parar

O Specrails reinicia-o sozinho e diz-lhe porque parou. Veja [se o servidor local parar](9-server-recovery-and-problem-reports.md).

## Partilhar um relatório delimitado

Retire credenciais, tokens de sessão e código-fonte alheio ao caso dos logs ou das capturas de ecrã. Envie os passos que reproduzem o problema e o que esperava, através do [gestor de issues](https://github.com/fjpulidop/specrails-desktop/issues) do projeto.

## Telemetria do pipeline

A telemetria do pipeline regista localmente traces, métricas e logs dos jobs do pipeline em fila, no formato padrão OpenTelemetry. Vem ativa nos projetos sem escolha guardada; desative-a em **Definições do projeto ▸ Telemetria ▸ Telemetria do pipeline**. Quando um job tem telemetria, o botão **Exportar diagnóstico**, na página do job, descarrega um ZIP com os metadados do job, os sinais, o log e um resumo legível. As execuções de loops e as missões não são registadas. Nada é enviado para lado nenhum.

A mesma secção tem o **Registo de ações dos agentes**: um registo do que os agentes leram, escreveram e executaram neste projeto. Escolha quantos dias o guardar; pode exportá-lo a partir de um job ou da revisão. O conteúdo dos ficheiros e os valores do ambiente nunca são guardados.

## Evidências de conclusão

Cada execução de um loop guarda o seu próprio resultado, com ou sem telemetria. Mostra em separado se a execução terminou, se o trabalho foi aceite e o que foi entregue. Veja como [ler o resultado da implementação](../pipeline/2-the-job-detail-view.md).
