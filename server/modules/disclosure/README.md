# disclosure

**Progressive disclosure** of Specrails concepts for people coming from Claude Code or Codex.
A newcomer starts as a chat (a mission with their repository); the other concepts appear when
they become useful. The app setting `interfaceLevel` is `auto` (this rule, the default) or
`full` (everything). It owns no table: four keys in `desktop_settings`. The client side is
`client/src/context/InterfaceLevelContext.tsx` (see the
[onboarding feature](../../../client/src/features/onboarding/README.md#progressive-disclosure-client)).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Concepts, hints, the visibility rule, the baseline, patch parsing | [domain.ts](domain.ts) (pure) |
| Ports: settings store, usage source | [ports.ts](ports.ts) |
| Read (baseline written once, usage only when it decides something), update | [application.ts](application.ts) |
| Counts from each project's spec store and home, and the app database | [adapters/usage.ts](adapters/usage.ts) |
| Routes and the `desktop.interface` broadcast; composition in [desktop-router.ts](../../desktop-router.ts) | [adapters/http.ts](adapters/http.ts) |
| MCP v2 parity: `specrails_settings` section `interface` | [settings tool](../../mcp/v2/tools/settings.ts) |

## The rule

Under `auto`, for an install whose baseline is `new`, each concept of `DISCLOSURE_CONCEPTS`
shows from usage in **any** project (switching project never hides it) or from a first-use
flag. `resolveDisclosure` in [domain.ts](domain.ts) is the rule; the counts come from
`createRegistryUsageSource` in [adapters/usage.ts](adapters/usage.ts) (each project's spec
store and home; anything unreadable counts as nothing):

| Concept | Shows when |
| --- | --- |
| `specs` | a project's spec store holds a Spec, or its home holds a chain of Specs |
| `rails` | a project's home holds a Spec built alone on a rail (building, delivered or stopped) |
| `board` | `specs` or `rails` shows, or its own first-use flag is set |

Missions are always shown (they are the chat); their count is reported with the usage.

A first-use flag (`reveal` in the PATCH) shows a concept with no usage yet. `full`, or a
baseline of `existing`, shows everything.

## Keys

- `interface_level`: `auto` | `full` (absent: `auto`).
- `interface_baseline`: `new` | `existing`, written by the first read. Any registered project
  or mission at that moment makes it `existing` (an upgrade keeps the full interface and marks
  every hint seen).
- `interface_revealed`: JSON list of first-use flags.
- `interface_hints_seen`: JSON list of the "coming from Claude Code / Codex" hints already shown
  (`CONCEPT_HINTS`). `[]` shows them again.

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
