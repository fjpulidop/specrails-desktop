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
  build session that is tens of thousands of tokens.
- **The newest user turn is always written once.** The cache ends before it.
  It is then re-read by every later request of the session, every tool call
  of every later turn included. Its order cannot change what is cached; its
  size is what it costs, turn after turn.

## What Desktop sends

| Part | Where it goes | Changes when |
| --- | --- | --- |
| System prompt: the operator core ([agent-operator-prompt.ts](../../server/modules/missions/runtime/agent-operator-prompt.ts)) or, in a build session, the build instructions ([instructions.ts](../../server/modules/harness/domain/instructions.ts)), the person's instructions, the slots line, the sub-agent or delegation addendum | Core `session.open` / `session.update` `systemPrompt` (Codex, Gemini and Kimi missions: the cwd instructions file) | the configuration changes: instructions edited, sub-agents switched, slots declared |
| Session configuration: model, effort, policy with the MCP server list | Core `session.update`, every turn | the configuration changes |
| Specrails tool definitions (in-app `tools/list`) | the provider, from the Specrails MCP server | a new app version, or "Run sub-agents with" changing who launches them (what is for sub-agents is listed only where Specrails does) |
| The user turn | Core `session.send` | every turn (below) |
| Steering | `session.send` `steer`: fixed instructions and the messages | per steer |

The user turn, in order ([agent-chat-manager.ts](../../server/modules/missions/runtime/agent-chat-manager.ts)):

1. The history seed, only when the provider session is fresh.
2. The header: `[Active project: … | Provider | Model | Reasoning effort | build facts | Slots | Public GitHub repos | App language | Surface]`. It changes only with the configuration.
3. The project snapshot ([agent-context-resolver.ts](../../server/modules/missions/runtime/agent-context-resolver.ts)), or a one-line pointer to the one the session already holds.
4. A review the build agent must address, once (rides the next user turn).
5. The open plan, and what happened out of the agent's sight since its last turn ([turn-news.ts](../../server/modules/missions/runtime/turn-news.ts)).
6. The telemetry line (build session): the only volatile values. In a mission, the line that asks for a first word (`openingNote`), always the same with each provider; before it, only after a turn that the person stopped, that what they asked there is not pending.
7. The person's message, attachments and resolved references.

Two calls leave nothing in the cache, because nobody sends the same text twice: a question to a
model without tools (the reader of an Intent, the title of a mission), sent with the cache off.

## Measure

The harness
[prompt-cache.test.ts](../../server/modules/missions/runtime/prompt-cache.test.ts)
drives turns through the real mission manager, `MissionCoreSessions` and the
Core session runner; only Core's host is simulated. It records exactly what
each turn sends. Three scenarios:

- A pinned mission, 8 turns. The project changes before turns 2, 4 and 6, the
  plan opens and advances, and before turn 6 the person's connectors arrive in
  another order (the same set).
- A build session (`flow:<id>`), 8 turns. Cost and context grow every turn and
  sub-agents come and go.
- A mission that continues in a fresh provider session (history seed).

```sh
PROMPT_CACHE_REPORT=1 npx vitest run server/modules/missions/runtime/prompt-cache.test.ts
```

It prints, per turn: system prompt and configuration bytes and hash, Desktop's
part of the turn (bytes and o200k tokens, an estimate; Claude counts somewhat
more), the bytes repeated from the previous turn, the first byte that changed,
and the offset and size of each part.

## What used to churn, and why

- **System prompt: stable.** It was already byte-identical on every turn
  in both kinds of session.
- **The MCP server list followed its sources' order.** That is the
  connector plan, external servers and plugins. The same set in another order
  (a provider config rewritten, an inventory refresh, settings saved again) is
  a different policy, so Core restarts the provider process, the tool
  definitions move, and the next request rewrites the whole prompt.
- **The project snapshot was repeated on every turn** (about 1.3 kB, ~330
  tokens), even when nothing had changed. It also carried
  `snapshot.captured_at`, so no two turns were alike. Its `spec.counts` keys
  followed whichever spec changed status first.
- **The build telemetry sat inside the header**, so the header changed on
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
- `intentTurnNote` ([flow-turn-context.ts](../../server/modules/missions/runtime/flow-turn-context.ts))
  holds only facts of the whole build. The telemetry line goes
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

Measured with the harness when the fixes landed: Desktop's part of a mission
turn went from ~569 to ~356 tokens (−36%), of a build turn from ~547 to ~258
(−52%); the header became identical on every turn; and a connector reorder no
longer restarts the provider process and rewrites the whole prompt. Every
later request re-reads each token a turn writes, so the read savings weigh far
more than the writes. Run the harness for today's numbers.

## Regression tests

- [prompt-cache.test.ts](../../server/modules/missions/runtime/prompt-cache.test.ts):
  - system prompt and session configuration byte-identical on every turn, a
    connector reorder included;
  - the header identical turn after turn, every change after it, the person's
    message last, the telemetry right before it;
  - the snapshot only when it changed, never on a session that does not hold
    it, the header once in a seeded turn;
  - same inputs, same bytes;
  - the same Specrails `tools/list` for every in-app session with the same sub-agent setting; that it does not change
    from one turn of a mission to the next, nor in its build, is in
    [mission-flow-turns.test.ts](../../server/modules/missions/runtime/mission-flow-turns.test.ts).
- [agent-context-resolver.test.ts](../../server/modules/missions/runtime/agent-context-resolver.test.ts):
  the snapshot free of clock and key order; `projectSnapshotForTurn` and
  `rememberProjectSnapshot` case by case.
- [core-session-runner.test.ts](../../server/modules/missions/runtime/core-session-runner.test.ts):
  `sessionPolicyFor` order.
- [turn-telemetry.test.ts](../../server/modules/agent-sessions/__tests__/turn-telemetry.test.ts):
  rounding.
- [flow-turn-context.test.ts](../../server/modules/missions/runtime/flow-turn-context.test.ts):
  the build note without telemetry.

## Left as is

- **Configuration changes rewrite the cache once, by design.** These apply on
  the next turn, as documented:
  - model, effort or the person's instructions;
  - "Allow sub-agents" and "Run sub-agents with";
  - the connector toggles (the `SPECRAILS_MISSION_CONNECTORS_OFF` marker).

  Holding them to the next session would hide the person's change.
- **Codex with personal instructions** loads the operator core twice: from
  `AGENTS.md` and in the session system prompt above the instructions. It is
  cached, but re-read on every request. Removing one copy changes their
  precedence, so it needs its own check.
- **Legacy transports** (no Core): the MCP list in spawn arguments still
  follows the settings' order (spawn arguments are another change's area).
- **The pointer needs a context measurement.** A provider that reports none
  always gets the whole snapshot (the previous behaviour).
- **A per-turn rule kept on purpose:** the Public GitHub repos note (~150 B,
  off). It is not in the system prompt.
- **The build session's snapshot** still says the operator cwd is app-owned; a
  build session works in the Spec's checkout.
