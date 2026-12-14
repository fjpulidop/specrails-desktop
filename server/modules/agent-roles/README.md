# Agent roles

Session helper roles: Desktop-owned agents an orchestrating session delegates
to (`custom-sr-builder` implements, `custom-sr-verifier` checks without
editing, `custom-sr-runner` runs given commands and summarises). They are
rendered in the session provider's own agent format and materialised into the
session directory (the Intent worktrees today) as overlay-owned files, so they
never reach a delivery. Feature guide: [Intent mode](../../../docs/internals/intent-mode.md#helper-roles).

## Resolution (nothing changes by default)

The mission picker keeps governing the main agent. Per role:
mission switch "use the mission model for everything" > the mission's per-role
override > the project setting (`agentRoles`) > the app routing
(`roleRouting`, default `inherit`).

- `inherit` (default): every helper runs on the mission's provider, model and
  effort: exactly today's behaviour. The mission shows nothing new.
- `tiered`: builder inherits; verifier `balanced`, runner `fast`: tiers of the
  SAME provider from its `sessionRoles` contract, never stronger than the
  mission's model or effort, never another provider (that is only the explicit
  "Run sub-agents with" setting). An unknown model strength keeps the mission
  model. An explicit model id must belong to the mission's provider.

## Opt-in and host-run roles

A role with `optIn` in the catalog (`OPT_IN_AGENT_ROLE_IDS`: the scribe) is off
until a project or a mission stores `{ enabled: true }` for it; a setting that
only picks its model does not turn it on. Everything else (layers, tiers, "use
the mission model for everything") resolves as for the other helpers.

A role with `hostRun` (the scribe) is run by Specrails itself, never called by
the session: no agent file is rendered for it on any provider (a file an older
version wrote is removed), it needs no `sessionRoles` support, and its resolved
engine is what its runs use. The scribe keeps the OpenSpec change of an Intent
current, see [the living spec](../../../docs/internals/intent-mode.md#the-living-spec).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Settings shapes and strict parsing (app, project, mission) | [../../shared/agent-role-settings.ts](../../shared/agent-role-settings.ts) |
| Role catalog (stack-neutral instructions), resolution, rendering, handoff seed | [domain.ts](domain.ts) (pure) |
| Provider support (directory, format, tiers, model rank) | `ProviderAdapter.sessionRoles` in [providers/types.ts](../../providers/types.ts); Claude and Codex adapters |
| Writing the files (overlay-owned, commit-excluded, never through a source link) | [adapters/materialize.ts](adapters/materialize.ts) over `writeGeneratedOverlayFiles` in [worktree-overlay.ts](../../worktree-overlay.ts) |
| Reading a conversation's effective helpers | [adapters/runtime.ts](adapters/runtime.ts) |
| `GET/PATCH /api/agent/conversations/:id/roles` | [adapters/http.ts](adapters/http.ts) |
| Storage | app `desktop_settings.agent_role_routing`; project `config.agent_roles`; mission `agent_conversations.role_routing` (desktop migration 48) |
| Composition (resolver, router, Intent turn preparation) | [server/index.ts](../../index.ts) |
| MCP v2 | `specrails_settings` section `agent_roles` (app: `roleRouting`; project: `agentRoles`); `specrails_missions(update, options.roles)` and `get` (`helpers`, shown when they differ; `fields: ["roles"]` always) |

Providers: Claude (`.claude/agents/*.md`, frontmatter `model`, `effort`,
`disallowedTools`) and Codex (`.codex/agents/*.toml` custom agents: `name`,
`description`, `developer_instructions`, `model`, `model_reasoning_effort`).
Gemini and Kimi declare no `sessionRoles`: their sessions get the handoff note
only and the orchestrator briefs a general sub-agent the same way.

## Invariants

- Only Desktop-reserved paths are written (`<provider>/agents/custom-sr-*`,
  `.specrails/intent-handoff.md`); a file the checkout owns is never
  overwritten. The path itself authenticates a generated file in every later
  overlay pass, so it stays commit-excluded whatever its content.
- An overlay-owned whole-directory link on the way is turned into a real
  directory of per-child links first: nothing is written into a workspace or a
  person's checkout.
- Resolution is pure and provider-agnostic; the domain never imports the
  provider registry.

## Verify a change

```bash
npx vitest run server/modules/agent-roles server/worktree-overlay.test.ts server/modules/intent/__tests__/bindings.test.ts
npx vitest run server/mcp/v2/tools/settings.test.ts server/mcp/v2/tools/missions.test.ts server/modules/project-settings
npm run typecheck && npm run audit:architecture
```

## Reviewed public entry points

- [index.ts](index.ts)
