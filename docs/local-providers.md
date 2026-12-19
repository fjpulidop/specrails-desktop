# Local AI engines (OpenAI-compatible endpoints)

Specrails can use a model served on your machine or network through an OpenAI-compatible API (Ollama, llama.cpp, vLLM, LM Studio and similar).

## Add a connection

1. Open **Settings → AI providers → Provider connections**.
2. **Add local engine**. Give it an id (`local`, `lan-box`, …), the base URL (`http://127.0.0.1:11434/v1`, `http://192.168.1.20:8080/v1`) and, when the server needs a key, the **name of the environment variable** that holds it (for example `LOCAL_ENGINE_API_KEY`). Specrails never stores the key; it reads it from the app's environment when it starts a turn.
3. **Test connection** calls `GET <baseUrl>/models`, shows whether it answers and lists the models. Pick a default model.
4. **Save**. The engine is selectable at once, without a restart.

Optional per connection:

- **Rates** (USD per 1M input and output tokens). Without them the cost is *unknown*, never `$0`; with them it is an **estimate**.
- **Reasoning effort**: turn it on only when the server accepts the `reasoning_effort` field. Off, the field is never sent.
- **Context window (tokens)**: the server's real context size (default 32768), so old tool results are dropped before the server refuses a request.

The **Agent loop** (Compact or Free) and **Recommended for small models** controls are still on the card and saved with the connection. Agent loop drove the old implementation pipeline; nothing reads it now.

### The key comes from the environment

`apiKeyEnv` names a variable that must exist in the process that runs the server. An app launched from Finder, the Dock or the Start menu does not inherit shell-only exports (`~/.zshrc`); the card then warns *"not set in the app process"*. Set the variable system-wide (`launchctl setenv`, Windows user environment variables) or launch the app from a terminal that has it. Servers that need no key need none of this.

## How it runs

A local engine runs through the **local agent runner** (`specrails-local-runner`), a small process shipped inside the app. It performs the tool loop (Read, Grep, Glob, Bash, Write, Edit), keeps resumable sessions under `~/.specrails/local-runner/sessions/`, and emits the same event stream as the Claude CLI, so Specrails treats it as one more CLI. Missions get the Specrails MCP tools and your enabled external MCP servers; a read-only mission gets only the runner's reading tools plus MCP. Details: [Local agent runner](internals/local-agent-runner.md).

On a machine with only a local engine, new missions start on it instead of a missing CLI. A local engine counts as available only while its endpoint answers the `GET /models` probe (every 60 s, 3 s timeout); an endpoint that is down leaves it out of the selectors. Selectors show the connection's label, or its id.

## Which models work

The wiring works with any model; the quality does not. Building a Spec needs reliable tool calling and long-context instruction following:

- Recommended: tool-calling coder models of about 30B parameters or more, on a server that advertises `tools` support.
- Usable for conversation: 7–14B instruct models.
- Not recommended for building: models without native tool calling (the runner has to send malformed calls back).

Try a short mission before trusting a new model with a rail.

## What a local engine does not have

- No native cost: unknown unless you set rates.
- No images or attachments.

## Analytics

Every call records `provider = <connection id>`, the model id and the token counts from the server's `usage` block. Cost is empty (*cost unknown (local engine)*) unless rates are set, in which case it is marked estimated. The engine filter in Analytics lists local engines once they have rows.

## Turning it off

`SPECRAILS_LOCAL_ENGINES=false` (or `0` / `off`): no local engine is registered or probed, selectors show CLIs only, and the runner is never started. Connections stay saved. `VITE_FEATURE_LOCAL_ENGINES=false` shows the older plain connection rows instead of the connection card.

## Troubleshooting

- **Engine missing from selectors**: the last probe failed. Test the connection.
- **`401` / "not authorized"**: the key variable is unset in the app process, or wrong. See above.
- **A mission turn fails with `exceeds the available context size`**: a mission turn carries the instructions and the Specrails tool schemas (about 20–30k tokens before the model writes anything). Raise the server's window (Ollama `OLLAMA_CONTEXT_LENGTH`, llama.cpp `-c`, LM Studio *Context Length*); 64k is a comfortable floor for missions.
- **A turn ends with a context-length error**: the runner drops old tool results and retries once; a second failure shows the server's message.
- **Cost shows `—`**: expected without rates.

See also [Subscription usage](subscription-usage.md) for Claude and Codex plan allowance.
