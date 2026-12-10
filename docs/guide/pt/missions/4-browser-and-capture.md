# Navegar, capturar e anotar

Use o navegador da missão para inspecionar a aplicação que está a construir e dar ao agente contexto visual concreto.

## Escolher a superfície certa

A aplicação nativa usa WebKit no macOS e WebView2 no Windows para a navegação das missões. Os fluxos de desenvolvimento e de captura no navegador usam uma superfície baseada em Playwright. As capacidades de renderização, autenticação e captura diferem entre elas; uma vista de navegador não é automaticamente uma gravação de todo o seu ambiente de trabalho.

Abra a página relevante, escolha a área visível e aguarde que carregue. As janelas pop-up de início de sessão pertencem a essa sessão de navegação; conclua a autenticação na janela pop-up visível e volte à aplicação. Não cole palavras-passe nem tokens de sessão na missão.

## Tornar o feedback concreto

Selecione a região ou o elemento relevante e depois anote a captura no editor antes de a anexar à missão. As seleções concluídas, incluindo as capturas de tamanho completo, passam por este passo de revisão. Cancele para descartar a captura; se o anexo falhar, mantenha o editor aberto e tente de novo sem perder as anotações. Explique o que está mal, o que deveria acontecer e como verificá-lo. Por exemplo: «Nesta largura, mantém a ação principal visível sem deslocamento horizontal.»

Antes de passar uma missão para outra janela, conclua ou cancele uma captura em curso. A passagem nativa pode manter a sessão do navegador; a alternativa no navegador pode exigir que feche primeiro a superfície de captura. Uma captura de ecrã é evidência do que estava visível, não prova de que o comportamento da página está correto.
