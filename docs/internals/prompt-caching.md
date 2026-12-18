# Prompt caching

How what Desktop sends a provider session (Claude Code, Codex, any Core
driver) stays friendly to the provider's prompt cache. Nothing here is
configured, and nothing changes for the person.

## How the provider caches

A provider caches the longest prefix it has seen before: the system prompt,
then the tool definitions, then the earlier messages. A cache write costs about
1.25–2× an input token and a cache read about 0.1×. Two consequences:

- **Anything early that changes rewrites everything after it.** A byte in the
  system prompt, a tool definition or the order of the tools makes the next
  request write the whole prompt again, the history included. Late in a long
  Intent that is tens of thousands of tokens.
- **The newest user turn is always written once.** The cache ends before it.
  It is then re-read by every later request of the session, every tool call
  of every later turn included. Its order cannot change what is cached; its
  size is what it costs, turn after turn.

## What Desktop sends

| Part | Where it goes | Changes when |
| --- | --- | --- |
| System prompt: the operator core ([agent-operator-prompt.ts](../../server/modules/missions/runtime/agent-operator-prompt.ts)) or the Intent persona ([agent-flow-prompt.ts](../../server/modules/missions/runtime/agent-flow-prompt.ts)), the person's instructions, the slots line, the sub-agent or delegation addendum | Core `session.open` / `session.update` `systemPrompt` (Codex, Gemini and Kimi missions: the cwd instructions file) | the configuration changes: instructions edited, sub-agents switched, slots declared |
| Session configuration: model, effort, policy with the MCP server list | Core `session.update`, every turn | the configuration changes |
| Specrails tool definitions (in-app `tools/list`, 35,460 B) | the provider, from the Specrails MCP server | a new app version |
| The user turn | Core `session.send` | every turn (below) |
| Steering | `session.send` `steer`: fixed instructions and the messages | per steer |

The user turn, in order ([agent-chat-manager.ts](../../server/modules/missions/runtime/agent-chat-manager.ts)):

1. The history seed, only when the provider session is fresh.
2. The header: `[Active project: … | Permission level | Provider | Model | Reasoning effort | Intent facts and plan reminder | mission plan rule | Slots | Public GitHub repos | App language | Surface]`. It changes only with the configuration.
3. The project snapshot ([agent-context-resolver.ts](../../server/modules/missions/runtime/agent-context-resolver.ts)), or a one-line pointer to the one the session already holds.
4. The Back to Intent briefing, once.
5. The open plan.
6. The telemetry line (Intent): the only volatile values.
7. The person's message, attachments and resolved references.

## Measure

The harness
[prompt-cache.test.ts](../../server/modules/missions/runtime/prompt-cache.test.ts)
drives turns through the real mission manager, `MissionCoreSessions` and the
Core session runner; only Core's host is simulated. It records exactly what
each turn sends. Three scenarios:

- A pinned mission, 8 turns. The project changes before turns 2, 4 and 6, the
  plan opens and advances, and before turn 6 the person's connectors arrive in
  another order (the same set).
- An Intent, 8 turns. Cost and context grow every turn, helpers come and go,
  and a run settles once.
- A mission that continues in a fresh provider session (history seed).

```sh
PROMPT_CACHE_REPORT=1 npx vitest run server/modules/missions/runtime/prompt-cache.test.ts
```

It prints, per turn: system prompt and configuration bytes and hash, Desktop's
part of the turn (bytes and o200k tokens, an estimate; Claude counts somewhat
more), the bytes repeated from the previous turn, the first byte that changed,
and the offset and size of each part.

## What churned, and why

- **System prompt: stable.** It was already byte-identical on every turn
  (18,231 B mission, 11,352 B Intent with sub-agents and slots).
- **The MCP server list followed its sources' order.** That is the
  connector plan, external servers and plugins. The same set in another order
  (a provider config rewritten, an inventory refresh, settings saved again) is
  a different policy, so Core restarts the provider process, the tool
  definitions move, and the next request rewrites the whole prompt.
- **The project snapshot was repeated on every turn** (about 1.3 kB, ~330
  tokens), even when nothing had changed. It also carried
  `snapshot.captured_at`, so no two turns were alike. Its `spec.counts` keys
  followed whichever spec changed status first.
- **The Intent telemetry sat inside the header**, so the header changed on
  every turn. Its values were exact to the cent and the token.
- **A history-seeded turn carried the header twice**, before and after the
  history.
- **The mission header repeated the pin rule** that the operator core already
  states.

## Fixes

- `sessionPolicyFor` ([core-session-runner.ts](../../server/modules/missions/runtime/core-session-runner.ts))
  sends the MCP servers in one deterministic order: Specrails first, then by
  name, compared by code unit, never by locale. The same set is the same
  policy.
- `buildAgentProjectContextBlock` is deterministic: no clock, sorted counts,
  ties broken by spec id.
- `projectSnapshotForTurn` sends the snapshot only when the session does not
  hold it already. Otherwise the turn says `Unchanged since your previous turn;
  specrails_overview(context) reads it live`. It sends the whole snapshot on any
  doubt:
  - a fresh or seeded session, or another session;
  - changed content;
  - no context measurement, a compaction, or a context smaller than at the
    previous turn (renewed in place, or compacted);
  - 8 pointers in a row;
  - a previous turn that did not settle cleanly.

  The manager keeps the memory per conversation in memory only, so a restart
  starts with the whole snapshot.
- `intentTurnNote` holds only facts of the whole Intent. The telemetry line goes
  last in Desktop's part, right before the person's message.
  `buildTurnTelemetryLine` rounds its values: whole minutes; cost to the cent
  below $1, a tenth below $10, whole dollars above; context down to a multiple of
  5% (the delegate threshold still reads the measured value).
- The history seed is followed by the turn proper, with its header once.
- The pin sentence is gone from mission turns. The operator core says it.

The person's message stays last. Moving Desktop's part after it would change
nothing in the cache (the new turn is written whole either way), and the
question last is the order models answer best.

## Results

| | Before | After |
| --- | --- | --- |
| System prompts per session (mission / Intent) | 1 / 1 | 1 / 1 |
| Session configurations per session, mission (connectors reordered at turn 6) | 2: a process restart and a full rewrite | 1 |
| Mission: Desktop part per turn, turns 2–8 | 2,268 B (~569 tok) | 1,449 B (~356 tok), −36% |
| Mission: a turn whose project did not change | 2,257 B (~565 tok) | 958 B (~227 tok) |
| Mission: Desktop part, all 8 turns | 17,938 B (~4,494 tok) | 12,041 B (~2,960 tok), −33% (−34% tok) |
| Intent: Desktop part per turn, turns 2–8 | 2,006 B (~547 tok) | 954 B (~258 tok), −52% |
| Intent: Desktop part, all 8 turns | 15,867 B (~4,317 tok) | 8,457 B (~2,276 tok), −47% |
| History-seeded mission turn | 3,574 B (~841 tok) | 2,653 B (~633 tok) |
| Header identical on every turn | no: Intent telemetry inside, snapshot timestamp right after | yes (645 B mission, 468 B Intent) |
| First byte that changes between turns | 834 B mission, 434 B Intent | after the header; none when only the person's text changes |

**Estimate.** Desktop now writes about 210 (mission) to 290 (Intent) fewer
tokens per turn: ~270–360 input-token equivalents at 1.25×. Reads weigh more,
because every later request re-reads each saved token. An Intent of 40 turns at
25 requests a turn saves about 289 × 25 × (40·41/2) ≈ 5.9M cache-read tokens,
≈ 0.6M input-token equivalents. Each avoided MCP reorder saves one rewrite of
the system prompt (~5k), the tools (Specrails alone ~7k) and the whole history
at that point.

## Regression tests

- [prompt-cache.test.ts](../../server/modules/missions/runtime/prompt-cache.test.ts):
  - system prompt and session configuration byte-identical on every turn, a
    connector reorder included;
  - the header identical turn after turn, every change after it, the person's
    message last, the telemetry right before it;
  - the snapshot only when it changed, never on a session that does not hold
    it, the header once in a seeded turn;
  - same inputs, same bytes;
  - the same Specrails `tools/list` for every in-app session.
- [agent-context-resolver.test.ts](../../server/modules/missions/runtime/agent-context-resolver.test.ts):
  the snapshot free of clock and key order; `projectSnapshotForTurn` and
  `rememberProjectSnapshot` case by case.
- [core-session-runner.test.ts](../../server/modules/missions/runtime/core-session-runner.test.ts):
  `sessionPolicyFor` order.
- [turn-telemetry.test.ts](../../server/modules/agent-sessions/__tests__/turn-telemetry.test.ts):
  rounding.
- [flow-turn-context.test.ts](../../server/modules/missions/runtime/flow-turn-context.test.ts):
  the Intent note without telemetry.

## Left as is

- **Configuration changes rewrite the cache once, by design.** These apply on
  the next turn, as documented:
  - model, effort or the person's instructions;
  - "Allow sub-agents" and "Run sub-agents with";
  - the connector toggles (the `SPECRAILS_MISSION_CONNECTORS_OFF` marker);
  - helper roles (role files change the provider's sub-agent tool).

  Holding them to the next session would hide the person's change.
- **Codex with personal instructions** loads the operator core twice: from
  `AGENTS.md` and in the session system prompt above the instructions. It is
  cached, but re-read on every request. Removing one copy changes their
  precedence, so it needs its own check.
- **Legacy transports** (no Core): the MCP list in spawn arguments still
  follows the settings' order (spawn arguments are another change's area).
- **The pointer needs a context measurement.** A provider that reports none
  always gets the whole snapshot (the previous behaviour).
- **Per-turn rules kept on purpose:** the mission plan rule (~330 B) and the
  Public GitHub repos note (~150 B, off). They are not in the system prompt,
  and the per-turn reminder exists because agents skipped it otherwise.
- **The Intent snapshot** still says the operator cwd is app-owned. An Intent
  session works in its worktree.
