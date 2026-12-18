# Internals

These docs are primarily for contributors and people building on the app's API. They mostly describe how the app works under the hood — though a couple (like the profiles quick start) double as practical how-tos.

If you're a user looking for **how do I do X?** docs, head back to the [user guides](../README.md).

## Contents

Start with [the modular architecture decision](modular-architecture.md),
[the source map](source-map.md) and [the shared contributor/AI guide](../../AGENTS.md).

| Doc | What it covers |
|-----|----------------|
| [architecture.md](architecture.md) | Server modules, client layout, WebSocket protocol, process spawning, security model |
| [source-architecture.md](source-architecture.md) | Persistence boundaries, queue collaborators and unused-source audit |
| [api-reference.md](api-reference.md) | REST endpoint catalogue under `/api/*` and `/api/projects/:projectId/*` |
| [configuration.md](configuration.md) | Settings, env vars, kill switches, advanced flags |
| [git-invocations.md](git-invocations.md) | Read-only git without optional locks (`GIT_OPTIONAL_LOCKS=0`), live/stale `index.lock` handling, fair per-file diff budgets for prompts |
| [operations-runbook.md](operations-runbook.md) | Start/stop, port conflicts, recovery procedures, backups |
| [server-recovery-and-diagnostics.md](server-recovery-and-diagnostics.md) | Desktop relaunch of the local server (circuit breaker, same port/token), crash markers, event-loop stall probe and the local "Report a problem" ZIP with its redaction |
| [core-runtime-updates.md](core-runtime-updates.md) | Core runtime discovery, durable package updates, version reporting and recovery after partial workspace refresh |
| [mission-read-only-policy.md](mission-read-only-policy.md) | Read-only mission agents: per-provider native boundary that keeps MCP tools callable, Core session policy, kill switch, limitations and live evidence |
| [agent-sessions.md](agent-sessions.md) | Core resident agent sessions in Desktop: host per scope, runner seam, projection, rebuild, sub-agent UI and rollout flag |
| [companion-inbox-decisions.md](companion-inbox-decisions.md) | Paired companion as a decision remote for the Needs-you inbox: the four safe actions, their MCP permission tiers, what stays desktop-only (and why Discard is excluded), the `inbox.changed` nudge |
| [intent-mode.md](intent-mode.md) | Intent mode server side: lifecycle and sagas, worktree hand-off to a rail, Intent turns with interrupt delivery, capability gating, routes and events |
| [prompt-caching.md](prompt-caching.md) | Provider prompt caching: what each turn sends, what stays byte-identical, the harness and its before/after numbers |
| [spec-triage.md](spec-triage.md) | Spec triage: hashed deterministic inputs, the one cheap structured-output call, triggers, rail preselection and the recommended/chosen loop recorded per delivery |
| [existing-project-anchoring.md](existing-project-anchoring.md) | Existing-project anchoring (feedback-2026-10 phase 3 + rules inventory): ticket non-goals, architect clarifications on Jira, requirements demonstrated, baseline on touch, project rules; every surface gated on its Core capability |
| [programmatic-agent-runtime.md](programmatic-agent-runtime.md) | Paired Core build, per-role providers/local models, project settings, saved execution recovery and delivery boundaries |
| [programmatic-agent-runtime-validation.md](programmatic-agent-runtime-validation.md) | Paired implementation test results, packaging evidence and release limitations |
| [openspec-workflow.md](openspec-workflow.md) | `opsx:*` change lifecycle — used by the app itself for structured change management |
| [adding-a-provider.md](adding-a-provider.md) | How to add a new AI CLI: one adapter file plus one entry in the registry |
| [profiles.md](profiles.md) | Agent profiles quick start: open the Agents section, pick a profile per rail at launch, author custom agents in Agent Studio. For the true file-format and snapshotting internals, read `server/modules/agents/runtime/profile-manager.ts` and the profile-manager section of `CLAUDE.md` |
| [safe-pr-review-flow.md](safe-pr-review-flow.md) | The ask-first PR delivery: the `rail_pr_deliveries` row, decision state machine, the two synced decision surfaces (rail row + agent-chat card), the `on_review` ticket status and its Jira mapping |
| [agent-policy-and-continuity.md](agent-policy-and-continuity.md) | The in-turn Claude `PreToolUse` policy hook (deny list shared with `git-guardrails.ts`, fail-open policy, installation in owned directories, how denials reach the audit and transcripts) and restart continuity (turn markers, resume offers, update deferral, `--resume` id validation) |
| [user-environment.md](user-environment.md) | The person's own Claude Code / Codex setup in Specrails sessions: audit (honored, overridden on purpose, lost by accident), carrying hooks/plugins/skills/sub-agents/commands/CLAUDE.md into mission cwds and Intent worktrees, the read-only inventory and its one switch |
| [agent-actions-audit.md](agent-actions-audit.md) | The per-project `agent_actions` log: producers (provider streams, Core events, missions, MCP wrapper, provenance), redaction, batched non-blocking writer, JSONL/CSV export, review-packet summary and retention |
| [interactive-jobs.md](interactive-jobs.md) | Interactive-by-default jobs: the persistent-stdin session model, `finalize` vs `auto` settle modes, loop-step turn routing, accounting reconciliation, kill-switch matrix |
| [run-questions.md](run-questions.md) | The one question card every surface renders for a run that needs the person: shape, Core `questionOptions`, answers by option id / free text / rejection, instant cross-surface update |
| [loop-step-log-explorer.md](loop-step-log-explorer.md) | The step-grouped log surface for loop runs: the `loop_graph` / `loop_step` / `loop_step_end` event contract and seq guarantees, grouping + status model (interrupted rule, legacy fallback), follow mode, perf notes |
| [quality-floor-corpus.md](quality-floor-corpus.md) | The quality-floor corpus for loop changes: seeded review defects and clean controls, the slow real-suite scenarios, fault fixtures, how to run it per provider and how `quality-score.mjs` decides pass / fail / incomplete. |
| [loop-scorecard.md](loop-scorecard.md) | The loop scorecard: attempt, lineage and active-time definitions, the time buckets (plan, build, first and repeated suite runs, review, fix, control), failed-attempt tax, evidence flags and the double-counting traps of the run tables |
| [mcp-response-envelope.md](mcp-response-envelope.md) | MCP tool result contract: the `{ ok, summary, data, next }` envelope as text and `structuredContent`, stable error codes, destructive confirmation/dry run, hidden action aliases and per-action validation, server-side pagination, the board/spend/resources tools, MCP resources with subscriptions, prompts, and the `specrails_status` glance (sources, mood, etag) |
| [mcp-activity-in-desktop.md](mcp-activity-in-desktop.md) | What an external MCP client does shows in Desktop: missions and messages marked MCP, every change logged as an `mcp-action` row in the mission the session works with (or its `MCP · <client>` log mission), launches posting their cards there |
| [mcp-v2.md](mcp-v2.md) | MCP v2 (the default external catalog; `mcp_v2` is the escape hatch): the 15-tool catalog and its token budget, envelope v2, global refs, decision state and offers from domain rules, bound confirmation tokens, localization, untrusted marking, v1 aliases, and the file ownership and contracts every v2 work package follows |
| [mcp-v2-settings-coverage.md](mcp-v2-settings-coverage.md) | MCP v2 settings coverage: every GUI setting → its `specrails_settings` / `providers` / `blueprint` / `integrations` call, confirmation class, `source`, and the window-only ones with the reason |
| [gemini-mcp-registration.md](gemini-mcp-registration.md) | How MCP servers actually reach gemini-cli (`.gemini/settings.json` + trust env, FQN tool prefix) and the deferred `.mcp.json` gap on non-agent-chat surfaces |
| [../../DESIGN.md](../../DESIGN.md) | The design system record (Signal box at night): colour, type, radius, elevation, motion and component tokens derived from the shipped code; `visual-design-audit.md` stays the conventions log |
| [modal-standard.md](modal-standard.md) | The client modal standard: Radix primitive, five sizes, sticky header/body/footer anatomy, button order, named z-index layers (`client/src/lib/layers.ts`), one scrim and entrance animation, workspace-only resizing, 12px type floor |
| [native-window-surfaces.md](native-window-surfaces.md) | Modal surfaces as native OS windows in the desktop app (Settings, Job detail): `<Surface>`/`useNativeSurface`, URL params, result and close events, per-window capabilities, geometry, preference mirroring, web fallback, remaining dialogs |
| [browser-capture-performance.md](browser-capture-performance.md) | Embedded-browser fluidity: the CDP screencast → WS → canvas pipeline, the latency levers (non-blocking navigation, input coalescing, latest-frame-wins drawing, frame conflation), tuning knobs, and the OAuth popup design |
| [mobile-test-performance.md](mobile-test-performance.md) | Test in Mobile Device benchmark (Tapflow, real iOS/Android apps): method, cold/warm results, fixes and remaining limits |

**See also:** the app registers Claude Code, Codex CLI, Gemini CLI, and Kimi
Code as first-class engines. See [`../codex.md`](../codex.md) and the
[provider adapters](../../server/providers/) for each capability matrix. First-class
status is capability-aware: Kimi pure-output transforms fail closed.

## Contributing

For coding conventions, file naming, the coverage policy and WebSocket invariants, see [`AGENTS.md`](../../AGENTS.md). `CLAUDE.md` imports that shared guide; detailed history is kept in [optional reference notes](legacy-implementation-notes.md).

When adding a feature, follow the OpenSpec workflow: `/opsx:new → /opsx:ff → /opsx:apply → /opsx:verify → /opsx:archive`. The `/opsx:*` invocations resolve to command files under `.claude/commands/opsx/*.md` (the related skills under `.claude/skills/` are named `openspec-*`).
