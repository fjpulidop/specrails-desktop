# Motores de IA locais

Execute o Specrails com modelos alojados por si — Ollama, llama.cpp, LM Studio, vLLM ou qualquer servidor que fale a API chat-completions da OpenAI. Uma vez ligado, um endpoint local é um motor como qualquer outro: aparece no cabeçalho do rail, em Adicionar spec (Quick e Explore), no chat lateral e nas missões do agente.

## Ligar um endpoint

1. Abra **Definições ▸ Agentes Specrails ▸ Ligações de fornecedor** e escolha **Adicionar motor local**.
2. Indique um id, o URL base (por exemplo `http://127.0.0.1:11434/v1`) e, se o servidor exigir chave, o **nome da variável de ambiente** que a contém. A chave nunca é armazenada — o Specrails lê-a do ambiente da aplicação ao iniciar cada execução.
3. Clique em **Testar ligação**. O indicador fica verde quando o servidor responde e os modelos disponíveis são listados. Escolha um modelo predefinido.
4. **Guardar**. O motor fica disponível de imediato — sem reiniciar.

> Abrir a aplicação a partir do Finder, da Dock ou do menu Iniciar não herda os exports da shell. Se o cartão disser que a variável *não está definida no processo da aplicação*, defina-a no sistema ou inicie a aplicação a partir de um terminal que a tenha. Os servidores sem chave não precisam de nada disto.

Cada ligação tem também a definição **Loop do agente**. **Compacto** (predefinição) conduz modelos pequenos por passos curtos e estruturados — é o que permite a um modelo de 7–14B concluir o implement; **Livre** é o loop agêntico clássico para modelos fortes (~30B+). Ajuste a **janela de contexto** ao tamanho real do seu servidor para que o Specrails compacte antes de o servidor rejeitar um pedido.

## O que ganha

- Rails (implement, loops personalizados), Explore e specs Quick, chat e missões correm no modelo local.
- As missões mantêm as suas ferramentas Specrails e os seus servidores MCP externos.
- As sessões são retomadas entre turnos; os jobs interativos funcionam.
- O custo é honesto: os tokens são registados, o custo fica *desconhecido* a menos que indique tarifas (e então é assinalado como *estimado*).

Indisponível em motores locais: perfis de agente e papéis personalizados, enriquecimento SMASH / Contract Layer, anexos e telemetria do pipeline. O Project Builder funciona em modo só de saída (sem ferramentas); o contrato do blueprint é rígido, por isso use um modelo capaz.

> As missões precisam de uma **janela de contexto grande** no servidor (64k tokens ou mais): o prompt do operador mais os schemas de ferramentas do Specrails são grandes. O chat e o Explore funcionam bem com 32k. Se um turno falhar com *exceeds the available context size*, aumente a janela (Ollama `OLLAMA_CONTEXT_LENGTH`, llama.cpp `-c`, LM Studio *Context Length*).

## Escolher um modelo

A qualidade depende do modelo, não do Specrails. Para rails, use um modelo de código ajustado para tool calling com 30B parâmetros ou mais; modelos instruct mais pequenos servem para chat, Explore e specs Quick. Experimente uma sessão Explore antes de confiar um rail implement completo a um modelo novo.

## Desativar

Defina `SPECRAILS_LOCAL_ENGINES=false` no ambiente da aplicação para ocultar os motores locais em todo o lado. As ligações guardadas são mantidas e continuam válidas como fornecedores por papel do runtime programático.
