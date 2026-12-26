# Controlar o Specrails a partir de outra IA {#mcp-server}

O servidor MCP do Specrails permite que um assistente de IA como o Claude Code ou o Codex trabalhe com o Specrails: ler os seus projetos, definir e construir Specs e acompanhar o trabalho. O agente das suas missões usa as mesmas ferramentas.

## Ligar o Claude Code ou o Codex

O MCP do Specrails vem ativado por omissão. Abra **Definições ▸ MCP** e clique em **Ligar** junto ao Claude Code ou ao Codex, ou execute um comando num terminal:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

O Specrails adiciona-se à configuração do próprio cliente, guarda uma cópia de segurança do ficheiro, não escreve nenhum token de acesso e verifica a ligação de imediato. Repetir não faz mal. Depois, inicie uma nova sessão do Claude Code ou do Codex. **Copiar comando** dá-lhe o comando do próprio cliente, se preferir executá-lo você. Para outros assistentes, prima **Copiar configuração** em **Configuração do cliente**; não contém nenhum token.

`specrails-desktop mcp status` mostra que clientes estão instalados e ligados. Se algo não funcionar, execute `specrails-desktop mcp doctor`. Verifica a app, o ficheiro do token de acesso, a ponte e o Node que a executa, a entrada de cada cliente e uma ligação real, e indica a solução para cada problema. Não altera nada. Depois de atualizar o Node, clique de novo em **Ligar** se o assistente deixar de encontrar o Specrails.

## Decidir o que um assistente pode fazer

**Definições ▸ MCP** mantém os assistentes ligados sob quatro níveis de permissão. **Leitura** está sempre ativo; **Escrita**, **Iniciar IA** (construir Specs e outro trabalho que custa dinheiro) e **Destrutivo** estão ativos por omissão, e pode desativar qualquer um. Uma chamada que precise de um nível desativado é recusada com uma mensagem que o nomeia. Estes níveis também decidem o que o [Companion](4-mobile-companion.md) pode fazer.

**Perguntar antes de gastar** (no mesmo painel) é o valor acima do qual um assistente tem de lhe perguntar antes de iniciar trabalho pago; entregas, pull requests e eliminações perguntam sempre. Os assistentes recebem um único conjunto compacto de 11 ferramentas, com próximos passos sugeridos e respostas no seu idioma. As suas missões também usam este conjunto.

Cada decisão chega-lhe como um menu curto, com a opção recomendada em primeiro lugar. Antes de qualquer ação irreversível, ou de trabalho pago acima do seu limite, o assistente mostra uma pré-visualização e pergunta; o seu sim aplica-se apenas a essa ação exata. O servidor MCP vive dentro da app e só escuta no seu computador, por isso o Specrails tem de estar a correr; fechar a janela mantém-no a correr na barra de menus num Mac, e na área de notificação no Windows e no Linux.

Com um perfil na nuvem, um assistente também pode ver o que os seus outros computadores estão a fazer e pedir-lhes trabalho. Precisa do seu sim de cada vez para deixar entrar um computador, para [pedir algo a outro](../cloud/3-ask-another-computer.md), para continuar aqui o que ele está a construir, para retirar um projeto da nuvem e para eliminar um perfil ou a conta. Que um computador aceite pedidos só se ativa na sua própria janela.

## Usar os seus próprios servidores MCP nas missões

Os **Servidores MCP externos**, também em **Definições ▸ MCP**, disponibilizam os seus próprios servidores ao agente das suas missões. Marque um fornecedor para ativar um, ou use **Adicionar personalizado**. As missões usam estas ferramentas sem lhe perguntar primeiro, por isso adicione apenas servidores em que confia.

## Só para agentes: ligar o seu cliente

Quando uma pessoa pede a um agente que se ligue, leia o [guia dedicado de ligação MCP](https://specrails.dev/for-agents/mcp.md). Cobre a ligação com um só comando, o registo manual para o Claude Code e o Codex, a verificação e a resolução de problemas. A versão web é Markdown simples e não precisa de JavaScript.

Mantenha o Specrails a correr. Nenhum token pertence à configuração do cliente. O registo, por si só, não prova a ligação: conclua `initialize`, `tools/list` e uma chamada só de leitura, como `specrails_overview` com `{"action":"app"}`.

### Trabalhar com vários repositórios

Um projeto tem um único conjunto de Specs. Uma Spec pode nomear vários repositórios, e o mesmo caminho em dois repositórios não é o mesmo ficheiro.

### Definir e construir uma Spec

A conversa de uma missão define um Intent; com o seu sim torna-se uma Spec. Depois um agente constrói-a, em direto nessa conversa ou sozinho num rail com as suas regras, e a entrega passa pela verificação de cada critério e por uma revisão independente. Um assistente lê uma Spec com `specrails_specs` (`record`) e aguarda-a com `specrails_wait`; o sim, e qualquer alteração à Spec, continuam a ser consigo.

### Ler o resultado

Uma chamada que devolve resposta não prova que a ação teve êxito: leia os erros e os identificadores. Nunca adivinhe um id ou um caminho a partir de uma conversa antiga.
