# Agent actions audit

Records what agents read, wrote, executed, called over MCP or fetched, from the
streams Desktop already consumes, into each project's `agent_actions` table.
Exports JSONL/CSV and applies a per-project retention
(`agentAuditRetentionDays`, 30 days by default). Feature guide:
[agent actions audit](../../../docs/internals/agent-actions-audit.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Tool → kind mapping, policy-denial rows, redaction, target normalisation, export formats, retention cutoff | [domain.ts](domain.ts) (pure, no imports) |
| Batched writer, recording a producer's tool calls and denials, export/prune use cases, what a run did that may have written a file (`mayHaveWritten`, for the [harness](../harness/README.md) to tell its agent's work from everybody else's) | [application.ts](application.ts) |
| Persistence contract | [ports.ts](ports.ts) |
| SQL (batch insert in one transaction, queries, delete) | [adapters/sqlite.ts](adapters/sqlite.ts) |
| Per-project composition: sha256, retention timers, dispose | [adapters/runtime.ts](adapters/runtime.ts) |
| `GET /:projectId/agent-actions?format=jsonl\|csv&from=&to=` (project-wide window) | [adapters/http.ts](adapters/http.ts), registered by [project-router.ts](../../project-router.ts) |
| Public imports | [index.ts](index.ts) |

Producers live with their streams and record through `recordToolCall`:
`MissionSessionProjector` (Core session turns), `AgentChatManager` (the other
transports) and `recordMissionMcpAction` in `server/mcp/tools/types.ts` (MCP
calls a mission makes). A row's `run_id` is the mission conversation. In-turn
policy denials (source `policy-hook`) come from the same mission producers
(`recordPolicyDenial`) and the agent-policy spool
([agent-policy](../agent-policy/README.md)). Composition:
`server/project-registry.ts` (one runtime per project connection) and
`server/index.ts` (missions resolve the pinned project's recorder).

## Invariants

- `record()` never throws and never does IO. Storage errors are counted and
  rate-limit logged; they never reach the agent's turn.
- Contents, outputs, patches, environment values and MCP arguments are never
  stored. Commands are redacted before storage.
- A store is bound to one project connection. Missions write to their pinned
  project only.
- Reads are only as complete as each provider's stream.

## Verify a change

```bash
npx vitest run server/modules/audit server/modules/missions/runtime/mission-session-projector.test.ts server/modules/code/runtime/file-provenance.test.ts
npm run typecheck && npm run audit:architecture
```

## Reviewed public entry points

- [adapters/http.ts](adapters/http.ts)
- [adapters/runtime.ts](adapters/runtime.ts)
- [adapters/sqlite.ts](adapters/sqlite.ts)
- [index.ts](index.ts)
