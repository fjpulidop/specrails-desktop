# Ligar um fornecedor de IA {#ai-providers}

O Specrails funciona com a IA que já tem: uma CLI de programação com sessão iniciada no seu computador (Claude Code, Codex, Gemini ou Kimi), ou um modelo que você mesmo execute. A sua conta no fornecedor e a respetiva faturação continuam a ser suas.

## Ligar uma CLI

1. Instale a CLI com as instruções oficiais e inicie sessão com a conta que quer usar.
2. Abra **Definições ▸ Fornecedores de IA**. O Specrails encontra as CLIs deste computador e mostra se cada uma tem sessão iniciada.
3. Escolha o fornecedor, o modelo e o esforço em cada missão. A Spec que essa missão define é construída com os mesmos.

Ter a sessão iniciada não garante quota para a chamada seguinte. Se uma chamada falhar por causa da sessão ou de uma versão antiga, resolva isso antes de construir seja o que for.

## Ver quanto resta do seu plano

A barra de estado mostra um pequeno anel por fornecedor, que se vai enchendo à medida que usa a subscrição. Clique nele para ver todas as janelas de utilização e quando cada uma reinicia. **Definições ▸ Utilização de subscrições** mostra o mesmo com mais detalhe. Os valores incluem o que usa fora do Specrails.

## Adicionar um motor local

Um motor local é qualquer servidor com um endpoint compatível com a OpenAI.

1. Em **Definições ▸ Fornecedores de IA**, escolha **Mostrar ligações a fornecedores** e depois **Adicionar motor local**.
2. Introduza um id e o **URL base da API**, por exemplo `http://127.0.0.1:11434/v1`.
3. Se o servidor precisar de uma chave, introduza o **nome** da variável de ambiente que a contém. O Specrails nunca guarda a chave.
4. Prima **Testar ligação**. Lista os modelos que o servidor oferece.
5. Escolha um **Modelo predefinido** e guarde.

O motor fica então disponível nas missões.

- A **Janela de contexto (tokens)** tem de corresponder ao tamanho real do seu servidor. As missões precisam de uma grande: 64k tokens ou mais.
- O **Loop do agente** é **Compacto** para modelos pequenos (abaixo de cerca de 30B) ou **Livre** para modelos fortes. **Recomendado para modelos pequenos** aplica as opções que funcionam melhor com modelos de 7 a 14B.
- O **Custo** fica desconhecido, a menos que introduza tarifas; nesse caso é assinalado como estimado.
- Os anexos não funcionam com motores locais.

A qualidade depende do modelo. Experimente-o numa Spec pequena, em direto, antes de lhe deixar uma alteração inteira sozinho.

Se a app disser que a variável não está definida, é porque uma app aberta a partir do Dock, do Finder ou do menu Iniciar não vê as variáveis da sua shell. Defina-a para todo o sistema ou inicie o Specrails a partir de um terminal que a tenha.

## O que sai do seu computador

O Specrails guarda os seus registos no seu computador. O fornecedor que escolher recebe as mensagens, os ficheiros e as referências de que um pedido precisa. Um motor local recebe-os no seu próprio servidor.

Os projetos que põe num perfil na nuvem vão também para o Specrails Cloud, cifrados. Veja [o que vai e o que não vai](../cloud/1-profiles.md#what-travels).

Os fornecedores diferem no que suportam, como o esforço de raciocínio ou a orientação de uma resposta em curso. Veja [conectores e subagentes nas missões](../missions/6-organize-missions.md).
