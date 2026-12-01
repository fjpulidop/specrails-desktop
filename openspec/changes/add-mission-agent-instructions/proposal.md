## Why

The mission agent's behaviour is fixed by the operator core. A person cannot tell it how their team works: which of their own MCP tools to consult first, where their code lives, which conventions to follow. Teams that add their own MCP servers (a knowledge base, an internal catalog) have no way to say when the agent should use them.

## What Changes

- A new app setting, **Agent instructions**: free text (up to 8,000 characters) the person writes in Settings → Specrails Agents.
- The mission agent receives it on every turn after the operator core, under a heading that says it comes from the person and that it adds preferences but never relaxes the core rules, the permission ladder or confirmations.
- It reaches every provider the way the core does: the system prompt where the provider takes one, the cwd instructions file for Codex, Gemini and Kimi, folded into the turn otherwise.
- Empty instructions leave the prompt byte-identical to today's. Intent sessions keep their own prompt.

Not in this change: per-project instructions, sharing instructions as a file.

## Capabilities

### New Capabilities

- `mission-agent-instructions`: the person's own instructions for the mission agent.

### Modified Capabilities

None.

## Impact

- Server: `desktop-db.ts` (setting), `desktop-router-settings.ts` (`GET/PUT /api/settings`), `agent-operator-prompt.ts`, `agent-cwd-manager.ts`, `agent-chat-manager.ts`, MCP v2 settings keys.
- Client: a new Settings card, settings registry entry, 8 locales.
- Tests, missions README. No migration.
