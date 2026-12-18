# disclosure

**Progressive disclosure** of Specrails concepts for people coming from Claude Code or Codex.
A newcomer starts as a chat (a mission with their repository); the Board, specs, rails, Intent
and loops appear when they become useful. The app setting `interfaceLevel` is `auto` (this
rule, the default) or `full` (everything, as before). It owns no table: four keys in
`desktop_settings`. The client side is `client/src/context/InterfaceLevelContext.tsx`
(see the [onboarding feature](../../../client/src/features/onboarding/README.md#progressive-disclosure)).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Concepts, hints, the visibility rule, the baseline, patch parsing | [domain.ts](domain.ts) (pure) |
| Ports: settings store, usage source | [ports.ts](ports.ts) |
| Read (baseline written once, usage only when it decides something), update | [application.ts](application.ts) |
| Counts from each project's database and spec store, and the app database | [adapters/usage.ts](adapters/usage.ts) |
| Routes and the `desktop.interface` broadcast; composition in [desktop-router.ts](../../desktop-router.ts) | [adapters/http.ts](adapters/http.ts) |
| MCP v2 parity: `specrails_settings` section `interface` | [settings tool](../../mcp/v2/tools/settings.ts) |

## The rule

Under `auto`, for an install whose baseline is `new`, each concept shows from usage in **any**
project (switching project never hides it) or from a first-use flag:

| Concept | Shows when |
| --- | --- |
| specs | a spec exists |
| rails | a spec sits on a rail, or any job exists |
| intent | an Intent session exists, or the agent offered one (first-use flag) |
| loops | a loop of the person's own exists, or a loop has run |
| board | specs or rails show, or the person opened the Board |

Opening a surface (the Board, Loops, the Specs or Jobs pane) sets its first-use flag. `full`,
or a baseline of `existing`, shows everything.

## Keys

- `interface_level`: `auto` | `full` (absent: `auto`).
- `interface_baseline`: `new` | `existing`, written by the first read. Any registered project
  or mission at that moment makes it `existing` (an upgrade keeps the full interface and marks
  every hint seen).
- `interface_revealed`: JSON list of first-use flags.
- `interface_hints_seen`: JSON list of the "coming from Claude Code / Codex" hints already shown
  (`mission`, `intent`, `spec`, `rail`, `loop`). `[]` shows them again.

## API

- `GET /api/interface[?usage=1]` - `{ level, levelSource, baseline, effective, concepts, reasons,
  revealed, hintsSeen, usage }`. `usage` (totals) is read under the guided level or when asked.
- `PATCH /api/interface` - `{ level?, reveal?, revealed?, seeHints?, hintsSeen? }` (`reveal` and
  `seeHints` add, `revealed` and `hintsSeen` replace). Unknown fields or values: 400 before any
  write. Answers the fresh state and broadcasts `desktop.interface`.

## Invariants

- Never hide what is in use: usage reveals, first-use flags only add, a failed usage read shows
  everything, an `existing` baseline is never reconsidered.
- Counts only (no titles or contents); nothing is cached.

Run `npx vitest run server/modules/disclosure`.
