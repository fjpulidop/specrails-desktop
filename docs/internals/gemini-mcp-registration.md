# Gemini MCP registration

How MCP servers reach gemini-cli and what the app does about it. Verified
against **gemini-cli 0.49.0**.

## The facts

- **gemini-cli has NEVER read `.mcp.json`.** That file is a Claude convention. Gemini's only
  MCP surface is the `mcpServers` object in **settings.json** — user scope (`~/.gemini/
  settings.json`) or project scope (`<cwd>/.gemini/settings.json`).
- **An untrusted cwd suppresses MCP entirely.** With the trusted-folders gate unresolved, a
  headless (`gemini -p`) run exits **55** with `FatalUntrustedWorkspaceError`. The app-wide
  antidote is `GEMINI_CLI_TRUST_WORKSPACE=true` injected per spawn
  (`spawnGemini` in `server/util/cli-prompt.ts`).
- **Gemini exposes MCP tools under an FQN prefix**: `mcp_<server>_<tool>` — for the Specrails
  server, `mcp_specrails_<canonical name>` (e.g. `mcp_specrails_specrails_specs`). The mission
  operator prompt (`server/modules/missions/runtime/agent-operator-prompt.ts`) and the operator
  guide (`server/mcp/operator-guide/core.ts`) say so, so the model calls the right names.

## What the app does

- **Missions.** `prepareAgentMcp` (`server/agent-mcp-config.ts`) merges the `specrails`
  server entry into `<agent-cwd>/.gemini/settings.json` (read-if-exists, only the owned key
  touched) and returns `env: { GEMINI_CLI_TRUST_WORKSPACE: 'true' }` for the spawn. The
  generic `.mcp.json` write still happens alongside; gemini ignores it.
- **Plugins.** `server/plugin-manager.ts` writes a plugin's MCP entry into the file the
  adapter's `projectMcpPath()` names; Gemini's is `.gemini/settings.json`.

`mcpRegistration: 'project-json'` means "a JSON file in the project", not `.mcp.json`: a
provider with its own config surface needs `projectMcpPath()` and, like Gemini, any trust
env. See [adding a provider](adding-a-provider.md).
