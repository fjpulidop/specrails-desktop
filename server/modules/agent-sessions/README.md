# agent-sessions

Desktop as the host of Core's agent session runtime
(`specrails-core runtime host --stdio --scope <projectKey|global>`). Core owns
providers, sub-agents, usage semantics and the durable session journal.
This module owns:

- supervision of one host per scope;
- the protocol client;
- the surface-neutral projection of Core events into Desktop state.

Protocol: Core's `docs/agent-sessions/protocol.md`; how Desktop uses it: [agent sessions](../../../docs/internals/agent-sessions.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Wire types Desktop consumes, contract drift check | [domain/protocol.ts](domain/protocol.ts) |
| Typed protocol errors | [domain/errors.ts](domain/errors.ts) |
| Core events → surface-neutral projection operations (dedupe, gaps) | [domain/projection.ts](domain/projection.ts) |
| What a turn says and does: where each thing begins and ends | [domain/turn-pieces.ts](domain/turn-pieces.ts) |
| What is told of a group of calls (kinds, lines, failures, time) | [domain/turn-work.ts](domain/turn-work.ts) |
| Host supervision policy (start, backoff, degrade, retry, stop) | [domain/host-state.ts](domain/host-state.ts) |
| Turn telemetry line (cost, context share, live sub-agents) | [domain/turn-telemetry.ts](domain/turn-telemetry.ts) |
| Automatic session renewal decision (`decideRenewal`: none, pending, renew; thresholds and safe point) | [domain/renewal-policy.ts](domain/renewal-policy.ts), settings shape in [shared/session-renewal-settings.ts](../../shared/session-renewal-settings.ts) |
| Whether conversations run on Core sessions (`SPECRAILS_CORE_SESSIONS`: `auto`, `on`, `off`) | [domain/availability.ts](domain/availability.ts), [runtime/core-sessions-availability.ts](runtime/core-sessions-availability.ts) |
| Sub-agent policy and runtime per conversation | [domain/subagent-policy.ts](domain/subagent-policy.ts) |
| Host status routes | [adapters/http.ts](adapters/http.ts) |
| Apply events exactly once to a surface sink; rebuild and replay | [application/session-event-pump.ts](application/session-event-pump.ts) |
| Ports (host client, launcher, projection sink, clock) | [ports.ts](ports.ts) |
| JSON-RPC over stdio | [adapters/rpc-client.ts](adapters/rpc-client.ts) |
| Launching Core's host (Core and Node resolution, Windows-safe env, tree-kill) | [adapters/host-process.ts](adapters/host-process.ts) |
| One supervised host per scope, tracked sessions, restart and resume | [runtime/session-host-registry.ts](runtime/session-host-registry.ts) |
| Public imports | [index.ts](index.ts) |

## Invariants

- **No provider logic:** Desktop never interprets provider frames or branches on provider ids. It relies on the capabilities Core declares for each driver.
- **Projection:** Core's journal is the execution source of truth. A surface's tables are a rebuildable projection: the sink writes operations and the cursor in one transaction, events apply once by `(sessionId, seq)`, and gaps are filled from `session.events`.
- **Long sessions:** the pump owns its projection and reduces with `inPlace` (sub-agent updates write one map entry; `revert` undoes them when the commit fails, so a retry emits the same operations). Listeners must not keep the `state` they receive. An optional sink snapshot (`loadSnapshot`/`saveSnapshot`, versioned by `PROJECTION_SNAPSHOT_VERSION`) lets `attach` replay only the journal after it; anything unusable falls back to the full replay.
- **Unknown event types** from a newer Core are skipped. Contract drift is reported by `checkSessionContract`.
- **Degraded scope:** after repeated failures within the window, new turns in that scope use the legacy transport. A new turn re-probes a scope degraded by `journal_locked` or repeated failures (`ensureAvailable`, at most once per cooldown); `protocol_mismatch` and `driver_unavailable` wait for a manual retry.
- **Lost lease:** `host.leaseLost` closes the client with `lease_lost` and the host restarts (usually the lease expired while the machine slept). Only a start that finds another live owner is `journal_locked`.
- **Spec build sessions (additive):** Core contract 5.3 adds `session.send` delivery `interrupt`, per-driver `capabilities.interrupt` and the `flowSessions` capability. `checkSessionContract` reports `flowSessions` without affecting `compatible`; `hostSupportsFlowSessions` reads `initialize` (the session that builds a Spec needs it). Desktop never calls `session.interrupt` before an interrupt delivery.
- **Own process group:** the host is spawned `detached` (`spawnCoreHostProcess`), so a signal to Desktop's group never reaches it. Desktop stops it with `host.shutdown` and then a tree-kill. It is recorded while it runs, so a host that outlived a crashed server is killed at the next boot (`server/util/core-child-process.ts`).
- **Session renewal (Desktop decides, Core executes):** Desktop decides when a surface's session is renewed (`decideRenewal`, pure; `missions/runtime/session-renewal.ts` applies it at plan-step boundaries) and what the handoff carries; Core measures the context (`turn.closed.context`) and owns the lifecycle. With `sessionFreshProvider` (Core contract 5.24, `hostSupportsFreshProvider`; `checkSessionContract` reports `freshProvider` without affecting `compatible`) Desktop sends `session.update { providerSession: 'fresh', freshSeed }` and Core retires the provider process at the first point where nothing would be cut: same session id, `session.updated` `applied` or `deferred` then exactly one terminal outcome (`applied`, `superseded`, `dropped`), the process retires with `fresh_session`, a new `session.provider-ref` on the next turn. `freshSeed` is prefixed to the fresh session's first input whatever starts it (`notice.seed`, an optional event type Desktop projects as `seed.delivered`) and survives a restart; sends wait for the fresh session while the request is pending. Older Cores: Desktop checks `session.snapshot` for live work and closes the session (`session.close`, a new session id). Desktop never sends either field to a host that does not advertise it.
- **One host per scope:** a project's sessions live in Core's `~/.specrails/sessions/<scope>/`. Desktop never starts a second host for a scope.

## Verify

```bash
npx vitest run server/modules/agent-sessions server/modules/architecture.test.ts
```

The launcher test runs against `../specrails-core/dist` when a Core build with
sessions is present; otherwise it is skipped.

## Reviewed public entry points

- [index.ts](index.ts)
- [adapters/host-process.ts](adapters/host-process.ts)
- [runtime/session-host-registry.ts](runtime/session-host-registry.ts)
