# missions

This module owns missions: the conversation with the in-app agent, its turns
(on Core sessions or a provider's own transport), the input queue, the plan,
connectors, session renewal and the HTTP routes under `/api/agent`. Everything
lives in [runtime/](runtime/); tests sit next to the files they cover.

## Public entry points

The [boundary manifest](../boundaries.json) lists the files other modules may
import and every production file's dependencies; the architecture test rejects
undeclared changes. Prefer a focused file over a barrel.

- [runtime/agent-chat-manager.ts](runtime/agent-chat-manager.ts): `AgentChatManager`, the turn lifecycle
- [runtime/agent-chat-router.ts](runtime/agent-chat-router.ts): the HTTP routes
- [runtime/agent-chat-registry.ts](runtime/agent-chat-registry.ts): `getAgentChatManager()` without importing `index.ts`
- [runtime/agent-cwd-manager.ts](runtime/agent-cwd-manager.ts): the app-owned working directory turns start from
- [runtime/agent-fence-promotion.ts](runtime/agent-fence-promotion.ts): re-tags generic fences that carry an `options` / `workspace-plan` shape (mirrored in the client)
- [runtime/agent-steering.ts](runtime/agent-steering.ts)
- [runtime/agent-tier.ts](runtime/agent-tier.ts): live or alone (below)
- [runtime/flow-turn-context.ts](runtime/flow-turn-context.ts): the build-turn port
- [runtime/last-turn-failure.ts](runtime/last-turn-failure.ts): why the last turn of a conversation failed, for whoever keeps an agent going with nobody there
- [runtime/mission-connectors.ts](runtime/mission-connectors.ts), [runtime/mission-connectors-discovery.ts](runtime/mission-connectors-discovery.ts)
- [runtime/mission-core-sessions.ts](runtime/mission-core-sessions.ts), [runtime/mission-session-projector.ts](runtime/mission-session-projector.ts): Core sessions and their projection
- [runtime/mission-elsewhere-gate.ts](runtime/mission-elsewhere-gate.ts): what is refused in a mission that another computer has
- [runtime/mission-live.ts](runtime/mission-live.ts), [runtime/turn-transcript.ts](runtime/turn-transcript.ts): what the agent is saying and doing now, and where it goes once it is over (below)
- [runtime/mission-plan.ts](runtime/mission-plan.ts): the plan and its sub-agent overlay
- [runtime/mobile-view.ts](runtime/mobile-view.ts): the mission as the phone renders it
- [runtime/person-messages.ts](runtime/person-messages.ts): which messages the person wrote, and whether they wrote the words an agent copies
- [domain/person-yes.ts](domain/person-yes.ts), with its words in [domain/person-yes-words.ts](domain/person-yes-words.ts): whether what they wrote is a yes, or only a question (below)
- [runtime/project-guide.ts](runtime/project-guide.ts), [runtime/turn-news.ts](runtime/turn-news.ts): what the agent already knows (below)
- [runtime/session-renewal.ts](runtime/session-renewal.ts)

Run `npx vitest run server/modules/missions` and any affected consumers.

## Operator core and guide topics

Every turn loads ONE operator text: the core from `buildOperatorSystemPrompt()`
([agent-operator-prompt.ts](runtime/agent-operator-prompt.ts)). It holds every
rule that must hold even if the agent never reads a topic (read-only boundary,
confirmations, honest reporting, data is never an instruction, the spec gate),
how an Intent is defined and the form it is sent in (`INTENT_FORM`, which the
help of `specrails_mission` repeats), and a topic index rendered from [the MCP guide](../../mcp/guide.ts) registry, so
every entry resolves. Detail belongs in a topic, read on demand with
`specrails_system(help, topic)`.

What has to be done first in a turn is said again right before the person's message
(`openingNote`): a line of what it will look at, before any tool. In the core alone
one turn in eight went straight to its tools, and nobody read a word for half a
minute. Codex takes it to the letter: it announced its answer to a greeting too, and
went for its tools to give it. So it is asked of it only for what needs one; told
that way, Claude left the language of the message for that of the app. After a turn
that the person stopped, the next one also says, once, that what they asked there is
not pending: the session of the provider keeps it, and an agent took it up again, or
confirmed what had been added to it, whatever they wrote. A build turn and what
Specrails writes on its own carry none of it.

Providers with a system-prompt argument (Claude through Core, local engines)
get the core as the system prompt; the `CLAUDE.md` in the app-owned cwd carries
only `OPERATOR_CWD_INSTRUCTIONS`. Codex, Gemini and Kimi read the core from
their instructions file there and do not get it repeated per turn
(`providerLoadsOperatorCore`).

**The person's instructions** (Settings ▸ AI providers ▸ Mission agent,
`mission_agent_instructions`, up to 8,000 characters) are appended after the
core under a fixed preamble saying they never relax it; empty instructions
leave the prompt byte-identical. A pinned project's own instructions
([agent-instructions](../agent-instructions/README.md)) replace them under
`PROJECT_INSTRUCTIONS_PREAMBLE`. Build turns keep their own persona and get the
same instructions appended (`instructionsBlock`).

Every turn states whether agents may use other owners' public GitHub
repositories; the server enforces the same rule on every clone
([repository-access](../repository-access/README.md)). When work needs code out
of reach, the agent proposes a `workspace-plan` card; the
[workspace-setup](../workspace-setup/README.md) module carries it out after the
person approves.

## What the agent already knows

- **Of the project**, once per session with the project snapshot
  ([agent-context-resolver.ts](runtime/agent-context-resolver.ts)): the guides its
  repositories keep for people and agents
  ([project-guide.ts](runtime/project-guide.ts), cut to what fits) and what the
  person settled in earlier Specs of the project, in other missions
  ([decided-before.ts](../specs/domain/decided-before.ts)). None of it is asked
  again. While it defines, also what of the folder is not what a build starts from,
  when they are not the same ([build-base.ts](../../build-base.ts), `setBuildBase`):
  how far behind it is, which files, and how to look at them there. It waits 1.2 s at
  most for what the server has; what comes later is there in the next turn.
- **Of what happened out of its sight** ([turn-news.ts](runtime/turn-news.ts)):
  whoever knows binds itself (`bindTurnNews`) and the next turn begins with it.
  The composition root ([defining-host.ts](../../defining-host.ts)) binds what the
  person did on the card of the Intent being defined.

## Tools, boundaries and connectors

- **Read-only boundary.** [mission-tool-policy.ts](runtime/mission-tool-policy.ts)
  maps a mission turn to the provider's native read-only boundary while keeping
  MCP tools callable (`toolPolicy` / `retainMcpTools` spawn options, the Core
  session policy's `permissions` and `tools`). Kill switch:
  `SPECRAILS_MISSION_READ_ONLY=false`. Evidence per provider:
  [read-only missions](../../../docs/internals/mission-read-only-policy.md).
- **Sub-agents.** "Allow sub-agents" (project setting, else the app setting) is
  the only source: `policy.subagents` on Core sessions, `missionSpawnPolicy` on
  provider transports, resolved through `MissionCoreSessions.subagentPolicy`. A
  toggle applies on the next turn. See
  [agent sessions](../../../docs/internals/agent-sessions.md#the-sub-agent-tool-follows-the-setting).
- **Connectors.** A mission uses the provider's own connectors, filtered by an
  app-wide deny-list (`desktop_settings['mission_connectors']`, so anything new
  starts enabled). [mission-connectors.ts](runtime/mission-connectors.ts) holds
  the pure rules (`connectorTurnPlan`);
  [mission-connectors-discovery.ts](runtime/mission-connectors-discovery.ts)
  reads the provider configs, asks `claude mcp list` only when Settings asks
  (a turn never waits for it) and caches the result. Specrails' own MCP server,
  external MCP servers and plugins are never denied. A change sets
  `SPECRAILS_MISSION_CONNECTORS_OFF=<hash>` on the Specrails spec, so it applies
  on the next turn. A provider-transport turn plans synchronously
  (`planForCached`) so nothing async sits between a turn's start and its spawn.
  See [agent sessions](../../../docs/internals/agent-sessions.md#connectors-in-missions).
- **Tool search.** With Core's `deferredMcpTools`, Claude sessions defer MCP
  schemas; in-app turns get the v2 catalog marked `anthropic/alwaysLoad` except
  `DEFERRED_IN_APP_V2_TOOLS` ([v2/index.ts](../../mcp/v2/index.ts)).

## Prompt caching

Every turn keeps what the provider caches byte-identical: a static system
prompt, MCP servers in one order (`sessionPolicyFor`), and a user-turn header
that changes only with the configuration. Desktop's part of the user turn runs
from stable to volatile, ending with the status line (`buildTurnTelemetryLine`)
before the person's message; the project snapshot is resent only when the
provider session may not hold it (`projectSnapshotForTurn`). Harness:
[prompt-cache.test.ts](runtime/prompt-cache.test.ts); findings:
[prompt caching](../../../docs/internals/prompt-caching.md).

## Building a Spec in the conversation

A conversation that builds a Spec reaches missions only through the injected
`IntentTurnContext` port ([flow-turn-context.ts](runtime/flow-turn-context.ts),
`AgentChatManager.setFlowTurnContext`, bound by the composition root to the
harness's [build turns](../harness/runtime/build-turns.ts)); missions never
import the harness. A build turn runs in its own Core session (`flow:<id>`,
then the conversation and its project, so that no other build of the app has that name)
with the Spec's checkout as cwd and `FLOW_SESSION_BOUNDARY` (`permissions:
'bypass'`, default tools); a checkout under the app's worktrees gets its leased
port block (`PORT`, `SPECRAILS_RUN_PORT*`). Build turns never use a provider
transport, never overwrite the mission's own provider session and are recorded
with `surface: 'flow'`. Live, the first build session of a Spec this mission defined goes on from the mission's
own provider session (`IntentTurn.goesOn`), while that one holds little enough: it knows what it read. Only one of
the two has it open at a time, and each reads what the other left (`letGoOn`, `onlyWriter`,
[mission-core-sessions.ts](runtime/mission-core-sessions.ts)). The one that let go of it takes no other turn, since
what the build cost there would be counted again as its own: the mission goes on in a session opened there later
(`takenOver`), and the next Spec of the mission in the session of the one it built. A first turn that never begins
there is told everything in a session of its own. A null port leaves mission turns unchanged. When another
mission goes on with the Spec, `leaveBuild` stops the turn that builds it here, if
one runs, and closes that session; what the mission does elsewhere goes on. In
memory every session is known by its conversation and its name
(`missionSessionKey`), as its cursor is.

**Live or alone** ([agent-tier.ts](runtime/agent-tier.ts)): every turn carries
`mode`. `alone` is a build turn of a Spec built alone on a rail
(`IntentTurn.alone`); every other turn is `live`. Read, write and ai-spawn run
in both; a destructive action on Specrails is unavailable alone, and live it
runs only on a resend with a conversation-bound confirm token after the person
wrote in the conversation ([person-messages.ts](runtime/person-messages.ts),
enforced in `server/mcp/v2/core/registry.ts`). A mission never continues on its
own; only a rail pushes turns. The server mints a capability per turn; the
deprecated header and env names in agent-tier.ts grant nothing.

**The person's words** (`personSaid`, `person-messages.ts`): what only the
person decides about a Spec can also be done in the conversation. The agent
copies what they wrote, and the host looks for it: in this conversation, after
the moment the action asks for, whole when the message is short and in whole
sentences when it is long. It is not theirs when it is a quotation or code in
their message, when Specrails or an outside assistant sent it, when it came as an
order, through Cloud, from another computer or a phone (a phone paired with this
computer counts), or when it was sent less than three seconds after what it would
answer was in front of them. The record keeps the words copied; the whole message
(`wholeMessage`) stays in the conversation. What each action asks of them (which
missions, from when, and that one message counts once) is in
[`server/person-words.ts`](../../person-words.ts), for every route that takes `words`.

## A yes in their own words

The agent of a mission saves, starts, undoes, amends and delivers with what the
person wrote, copied as they wrote it: [person-words.ts](../../person-words.ts)
looks for it in the mission. [domain/person-yes.ts](domain/person-yes.ts) then
says whether that message is a yes. It looks at the words and nothing else, in
the languages of the app and a little of others: no model is asked.

- `yes`: it goes through. Nothing else has to be pressed.
- `look`: there is a yes with something beside it that these words do not tell
  ("yes, and take the time out"), or the agent copied a part of a long message.
  The agent is answered with the whole message, once, and believed when it calls
  again: it can read what no list of words says.
- `question`, `wait`, `more`, `only-save`, `unclear`: it is not one. The agent is
  told why and what to do about it, and the person says it again or presses it.

It errs on the side of asking, and more so with what leaves the computer: to
deliver, a yes with a change in it is not one. `onlyAsks` keeps a question from
undoing or changing anything. A way of saying it that is missing goes in its line
of [person-yes-words.ts](domain/person-yes-words.ts), with a message of its own
in the tests.

People tell things around a yes, and what they tell is made of words that are not
in those lines. So "not today", "my partner says" or "later" take a yes back when
they are said of it, in clauses that are understood whole, and leave it at `look`
when they are part of what they tell. A reason ("so the others can see it") and a
deadline ("before Friday") never hold it.

To choose is to answer: "on its own", "here with me" or "just save it for later"
are what is said to an agent that asks which way to have it built. They count to
build or to save, and never to deliver; which one it is, the agent knows, for it
asked. So does "can you just save it?", which to deliver is a question. What
stays on this computer is taken back with a press, and there the way they choose
is enough for a second reading wherever it is in what they tell.

What has no name in those words (to throw a Spec away, to close it, to erase
something for good) goes through `readOrder`: a yes, or an order that the agent
reads whole once more, and never a question nor a "no". It counts only in the
last thing they wrote.

## What a turn says and does

A turn is an ordered list of pieces: something the agent **said**, or a group of calls, its **work**. The rule that cuts it
is [turn-pieces.ts](../agent-sessions/domain/turn-pieces.ts) and the counting of a group
[turn-work.ts](../agent-sessions/domain/turn-work.ts), both pure and the same for every provider. A call closes what was
being said, words after it begin something else, and so does a message of the person that the agent takes on the way.

[turn-transcript.ts](runtime/turn-transcript.ts) takes each change of a turn everywhere it goes, for the turns that run in
Core ([the projector](runtime/mission-session-projector.ts)) and for those that do not
([process-turn.ts](runtime/process-turn.ts)):

- **What is open** is in the live record ([mission-live.ts](runtime/mission-live.ts)), which the reads and the windows share:
  the text so far, or the call that runs. It is in no table: Core's journal has it.
- **What is closed** is a row of `agent_messages`, stored in the transaction that moves the cursor. Its id comes from the turn
  and its place in it, so reading the journal again never doubles it, and `created_at` is when it began, with milliseconds: the
  order in which it is read. Every row takes it from the server's clock, never from the database's, which on Windows is up to
  16 ms behind. `core_turn_id` is its turn. What was said is a message of the agent. The work is a system row
  `{"kind":"turn-work", …}` with how many calls, of what kind, how many launched sub-agents (`agents`), and how long: never a
  command, a path or an output. Moving the plan and waiting for a sub-agent are not calls that count. One that was cut with its
  turn did not fail, though Claude tells it as an error, with words that are for the agent and nobody is shown; the lines that
  it was going to change are not counted.
- **A picture that a text shows by the path of a file** (`docs/page.png`, not an address) is copied to the attachments of its message
  as soon as its words are whole, by the same door and with the same limits as the ones that an agent makes
  (`importAgentGeneratedImage`), with what the text says of it (`writtenAs`), by which each window finds it there: those same
  words tell it, and its row afterwards. A path that is not whole is of the mission's folders: the worktrees of the Spec that
  it builds, else the repositories of its project ([written-pictures.ts](runtime/written-pictures.ts)). A whole one can be of
  anywhere in this computer, never of another of the network. Of one that is not there, a window says the name.
- **A file that is attached to the conversation** is said by its id, with the address `attachment:<id>`: as a picture it is
  shown, and as a link, when it is not one, it is given. It goes with that reply, and no other turn starts because of it.
- **What it cost** is a row of `agent_invocations` for each turn of Core, of its own id, written in the transaction that reads
  its end: also of one that the next message cut, and of one that nobody followed.
- **How it ended**, when it did not end by itself, is a row `{"kind":"turn-end", …}` with a code (`stopped` by the person;
  `budget` or `specrails_failure`, a rule of a rail; `other_computer` or `other_mission`, which went on with it; `closed`,
  `stop_unconfirmed`, or [why it failed](#why-a-turn-failed)). What an engine says of its own failure as if the agent said it is no message. When the app starts, a turn that
  was cut keeps all that it
  had said, read from the journal, and says so; a read of its mission waits for that, four seconds at
  most.
- **Why it failed**, when it is something that passes ([turn-failure.ts](../../turn-failure.ts): the session, the connection,
  the provider, a limit or the engine itself), is in its row of `agent_invocations`, with what was said (`failed_why`,
  `failed_with`). A turn that Specrails asked for and that never began has its row too. In a Spec built alone such a turn leaves
  nothing in the conversation and tells nobody (`waits` in `agent_error`): its rail reads those rows, tries again, and has one
  row of its own for what it waits for (`rail-wait`, [harness](../harness/README.md)). A session that nobody has answered in yet
  is left for a new one, so that no try reads the whole Spec one more time (`IntentTurn.isNew`).
- **The windows** hear `agent_stream` (which message, from where in it, what), `agent_tool` and `agent_tool_result` (with the
  group as it is by then) and `agent_message` (a row, new or written again), in the order of the
  [API reference](../../../docs/internals/api-reference.md). A phone hears the same in fewer and smaller frames, without inputs or
  outputs ([mission-frames.ts](../../mobile/mission-frames.ts)).
- **The calls of a group** are read from Core's journal when somebody opens it (`GET /conversations/:id/work/:workId`,
  [turn-work-calls.ts](runtime/turn-work-calls.ts)): 404 `work_not_here` where that journal is not, as in a fork or on
  another computer.

Whoever counts or reads what an agent said counts turns, not rows: `saidInTurn` gives all that one said, and `asTurns`
([turn-rows.ts](runtime/turn-rows.ts), which only reads and so runs in a page too) the messages as they are written for an
agent (a seed, a summary, a side question), one for each turn, so that the same turns take the same room as always. A message
that the person stopped before anything was said of it has a line after it that says so, or the agent would take it for one that
waits. Rows older than this have neither turn nor milliseconds and are read as they are.

`mission-turn-pieces.test.ts`, `turn-transcript.test.ts`, `turn-pictures.test.ts`, `turn-rows.test.ts` and `turn-pieces.test.ts`
cover these paths.

### Why a turn failed

[failed-turn.ts](runtime/failed-turn.ts) says it, for every provider and every engine, in two parts:

- **A code**, which each client puts in the person's language: `not_installed` (its program is not there), `not_started`,
  `exited` (it ended in the middle), `no_network`, `service_down`, `signed_out`, `limit`, `refused`, `provider_inactivity`,
  `tool_inactivity`, `policy_unenforceable`, `no_answer`, or `other`. Core types it since contract 6.1
  (`turn.completed.failure`, `input.state.failure`); of an older one it is read from the words of the program
  ([turn-failure.ts](../../turn-failure.ts)).
- **What the provider said last** (`detail`): one line, 300 characters at most, without secrets or the path of the home.
  The window and the phone keep it folded under the reason. It is absent when nobody said more than the code does.

The row, `agent_error` and MCP say the same code. A usage limit (`limit`) and a wait for the network (`no_network`) have
their cards, with the same words folded in them, and no row: their `agent_error` carries `card`, and that of the others
`stored`. One with neither could not be written in the conversation, and only the window that hears it tells it.

It is never something that the agent said. Older engines give the error as the last words of the turn: they are taken off
(`withoutError`), and if a window had begun to write them, `agent_message_withdrawn` takes them away.

A new code goes in `failed-turn.ts`, in `turnEnd` of the eight `client/src/locales/*/agent.json` and `endWords`
([turn-work.ts](../../../client/src/features/missions/lib/turn-work.ts)), and in `end` of the eight
`server/mcp/v2/i18n/*/missions.json` and [turn-end.ts](../../mcp/v2/core/turn-end.ts). Whoever does not know it says that
the turn failed, with the detail. The supervisor of a rail reads the code of the row too
([last-turn-failure.ts](runtime/last-turn-failure.ts)): one that only the person puts right goes there, so that it does
not send the agent to try again and again.

## Input delivery

- **Receipts.** A user bubble moves `sent` → `received` → `read`
  (`agent_inputs.receipt`, broadcast as `agent_input_receipt`, never
  backwards). `received` is transport acceptance (`onInitialInputAccepted`; on
  Core, when Core journals the input); the server records `read` for the turn's
  own input at its first model output, or when it settles cleanly.
- **Steering.** A send while busy is queued or steered into the running turn at
  its next tool boundary; only an explicit Interrupt cuts the turn. Without a
  `deliveryMode` the route decides for everybody (`takesWhatIsAdded`): in a mission
  of a project it is steered, since what they add is about what is being defined or
  built with them, and in one without a project it is queued. The same
  text, attachments and references within 10 s are one message when the same one
  wrote them (`recentDuplicate`; the send route answers `duplicate: true`). What waits
  can be the person's yes: an agent neither changes nor takes out what it did not write,
  and what anybody edits is theirs from then on (`WordedBy`). Turns the agent
  starts on its own ([mission-live.ts](runtime/mission-live.ts)) count as busy:
  input queues or steers into them and Stop interrupts them.
- **Stop** (`abort`) is over when the turn is, and until then the mission is busy. Pressed before the turn has begun, it is
  told to Core at once, which keeps it since contract 6.1, and told again when the turn begins to a Core that does not
  ([core-session-runner.ts](runtime/core-session-runner.ts)). What had been steered into that turn and it had not read is
  stopped with it, except when the queue is kept (`keepQueue`). When Core has not ended it in 10 s it is asked where the turn
  is, and told once more; 10 s later nobody knows, and the row says that and not that the person stopped it
  (`stop_unconfirmed`, `failed`). If its end comes after all, it takes the place of that row. The agent's own turn is stopped
  in the session where it runs, which after a change of session is not the mission's. Whoever asked and waits to know how it
  ended (an assistant, an order from another computer) is told by `howItStops`.
- **Quick replies.** `questionId` in a send names the message whose question it
  answers. It is refused (409 `QUESTION_PASSED`) when that is not the last thing
  said any more, or the agent is at work again and it would wait behind: a phone
  that was away, or a window of a computer that has just woken up, may still show
  it. The same words to another question are not a repeat. Whoever sends what the
  person tapped sends it; what they write does not carry it.
- **Turns that Specrails starts** (`startAutomaticTurn`: the checks of a pull request
  failed, a delivery ended, something came up on the card of an Intent) are rows of the
  person's side that they did not write. The key of each says what it is about
  ([automatic-turns.ts](runtime/automatic-turns.ts), which also runs in a page): the
  window and the phone put it in words, and MCP gives it as `automatic`. A key with a
  new name goes there, with its words, or reads only "Automatic turn".
- **Supervisor** ([mission-supervisor.ts](runtime/mission-supervisor.ts), pure;
  `superviseNow()` every 15 s): heals a Desktop turn Core does not run for 60 s,
  delivers input nothing holds, steers waiting input into the agent's own turn
  and reminds the agent of a stale plan. A heal leaves one quiet
  `mission-healed` row; `supervisorState()` reports the current hold.
- **Waiting for the network** ([mission-network-wait.ts](runtime/mission-network-wait.ts)):
  a turn the provider ended because it could not reach its API is not over. The
  mission probes the API (DNS + TCP, nothing sent) with backoff for up to 30
  min, holds queued messages, then continues with a short note and delivers
  them in order; it retries the interrupted turn once. After those 30 min only the
  person continues it, whatever answers, also when they went by with the app closed or
  the computer asleep. A Spec built alone does not wait here (`isAlone`): its rail does, for as
  long as it takes, and what was waiting already goes on there (`goOnAfterNetwork`). The wait
  persists in `desktop_settings` (`mission_network_wait:<id>`), renders as a
  `mission-network-wait` card plus quiet rows, is controlled with
  `POST /conversations/:id/network-wait` or MCP `specrails_missions(network_wait)`,
  and a wait that needs the person is an [inbox](../inbox/README.md) item.
- **Keep awake** (`keepAwakeMissions()`, [power](../power/README.md)): only
  work in flight holds the machine awake.

`mission-input-delivery.test.ts` covers these paths.

## The mission plan

[mission-plan-model.ts](runtime/mission-plan-model.ts) is the pure model;
[mission-plan.ts](runtime/mission-plan.ts) keeps it per mission and rewrites one
silent `mission-plan` row (`v: 2`) in place.

- Every source (Claude's task list or `TodoWrite`, Codex `update_plan`,
  `specrails_mission plan`) normalizes to steps with a stable `id`; several may
  be `in_progress`; `blocked` and `review` exist. The agent sends its steps once
  and then only the number of the one it is at (`now`, with `plan` or beside any
  other action): the ones before it are done.
- The published status overlays the agent's sub-agents: a live helper →
  `in_progress`, all finished → `review` until the agent completes the step;
  the agent's `completed` always wins. Sub-agents link to a step by the marker
  that starts their description (`[step 3]`, `[<id>]`), else to the single step
  in progress. After a restart the plan resumes from its row (`latestPlanRow`).
- The turn note (`missionPlanNote`) carries the effective plan, numbered.
- **Stale-plan reminder** ([mission-plan-nudge.ts](runtime/mission-plan-nudge.ts),
  rule `decidePlanNudge`): a plan with activity that has not changed for
  `planStaleMinutes`, a helper on a pending step, or a step stuck in `review`
  gets one short steered note, at most once per 15 min. Per-mission settings
  ([mission-plan-reminder.ts](runtime/mission-plan-reminder.ts), stored under
  `mission_autonomy:<id>`): `GET/PATCH /conversations/:id/plan-reminder`, MCP
  `specrails_missions(update, options.plan)`.
- Reads: `GET /conversations/:id/plan`, MCP `specrails_missions(get)`.

Mid-turn native updates keep the agent-side
`specrails_mission(acknowledge_inputs)`: only the agent knows it has read input
injected while a model request was already running.

## Context and usage

[mission-context-usage.ts](runtime/mission-context-usage.ts) (pure) measures a
session's context from a Claude turn's frames, the Claude session transcript
([claude-transcript-reader.ts](runtime/claude-transcript-reader.ts)) or a Codex
rollout ([codex-rollout-reader.ts](runtime/codex-rollout-reader.ts)). Values are
reported, never estimated, and broadcast as `agent_context_usage`; each Core
session keeps its own measurement (`agent_session_cursors.context_json`), so a
build session never overwrites the mission's.
[mission-usage-push.ts](runtime/mission-usage-push.ts) pushes `agent_usage`
(tokens and cost by agent, from accounting) at most once per mission per second.

## Start fresh with a summary

`POST /conversations/:id/session/renew` replaces a long provider session with a
summary ([mission-session-summary.ts](runtime/mission-session-summary.ts),
`AgentChatManager.renewSessionWithSummary`): one tool-less turn on the
mission's provider and model, from an empty app-owned cwd, over the bounded
transcript. The conversation is reserved meanwhile (input queues). On success a
`session-summary` row is posted (`agent_system_row`), the provider session and
context snapshot are cleared, and `buildSessionSeedBlock` seeds the next turn
with the summary plus the messages after it. Refused with 409 while a turn runs
(`MISSION_BUSY`) or when archived; a failed summary changes nothing (502). While
the conversation builds a Spec it renews the build's session instead
(`MISSION_IN_INTENT` for a `mission` target). Each call records one
`agent_invocations` row with `surface: 'session-summary'`.

**Automatic renewal** ([session-renewal.ts](runtime/session-renewal.ts)) renews
a Core session at a plan-step boundary (`onStepCompleted`) once its context
passes the `sessionRenewal` threshold (pure decision `decideRenewal` in
agent-sessions), only at a safe point (no live turn, queued input or live
sub-agents). It posts a `session-handoff` row and asks Core for a fresh
provider session in place (`MissionCoreSessions.freshProviderSession`,
`session.update { providerSession: 'fresh', freshSeed }`), or on older Cores
moves the build to a new Core session in the same worktree; one automatic turn
then continues. Handoff rows with reason `pause` / `resume` (posted by earlier
versions when an Intent paused) still seed the next session. Routes:
`GET/POST /conversations/:id/session/renewal`; WS `agent_session_renewal`.

## Missions on the person's other computers

A mission of a project in a [cloud profile](../cloud-profiles/README.md) is on one computer at a time.
`AgentConversation.elsewhere` (`{ computerId, name, workingSince?, gone?, coming? }`, from
[mission-home.ts](../agents/runtime/mission-home.ts)) is set while another one has it, or while it is on its way here
(`coming`). `gone` beside `workingSince`: that computer is not being seen, so nobody shows that its agent works. Meanwhile:

- **The routes**: `missionElsewhereGate` stands before every `/conversations/:id…` that is not a GET and answers 409
  `{ error: 'mission-elsewhere', code, detail, details: [computer], coming? }`. It lets through only what says nothing in the
  mission: its title, its star, archive (not while that computer is at work in it, see below), unarchive, branch, delete and
  restore, and stop, which ends what still runs of it here (409 when nothing does). A new route is refused until it is added
  there. Side questions are refused too: they start the provider and spend here.
- **Below them**: `sendMessage` and `delegateSubagent` throw `MissionElsewhereError`, `renewSessionWithSummary` refuses with 409,
  and what starts by itself is skipped (`startAutomaticTurn` answers `skipped`; system rows, plan rows and notes, the limit and network
  continues do nothing).
- **`missionLost`**: another computer continued it. Its turn stops as if the person had stopped it (what it had said is
  stored), what waited is kept as undelivered, the timers that would continue it end, and its sessions are not used again.
  A turn that is still being prepared (Core starting, the ports of a checkout) ends before anything is sent, as with any stop.
- **`missionTaken`**: this computer continued it. A session it had here from before knows nothing of what was said since, so
  its next turn starts a new one with `buildMovedMissionSeed`: as many of the newest messages as fit in 60,000 characters
  (17,000 for a local engine), the last summary or handoff when they do not reach it, the names of the files that stayed on the
  other computer, and the warning that its checkout may not be here. No AI writes it. The mark
  (`desktop_settings['mission_from_elsewhere:<id>']`) lasts until a turn has kept a session, also after a restart; the
  open plan rides every turn on its own.
- **`missionCaughtUp`**: something that the other computer had said arrives when the mission is here already and its session
  has begun. The next turn, whoever starts it, says it once at its head (`buildLateMessagesBlock`); the session goes on and no
  turn starts because of it. The ids wait in `desktop_settings['mission_late_messages:<id>']` until a turn that said them has
  kept its session, also when they arrive while the app closes. A message that changes or arrives again later is not said twice.
- **What the person writes from another computer** in a mission that is here comes as an [order](../cloud-profiles/README.md#asking-another-computer),
  through the same routes. Its message keeps where it was written (`by_order`), the agent is told so, and it counts
  as if the person had written it here: it can be the yes to a held-back action, and a build alone becomes a live one. Only what they wrote
  before the last thing the agent said had reached them (`unseen`) is no yes, because it answers something else.
- **`holdRestoredWaits`**: when the app starts, the network waits of the missions of a project in the cloud do not continue
  until the first round has ended, or has found out that there is no connection: another computer may have gone on with them.

`missionLost` and `missionTaken` are called once the row says who has it, because the windows that hear
`agent_conversation_changed` read it at once.
`mission-elsewhere.test.ts` and `mission-elsewhere-gate.test.ts` cover these paths.

## Archive, delete, branch, side questions

- **Archive.** The list takes `archiveScope` (active by default, archived, all;
  trash excluded). Archive returns 409 `MISSION_LIVE` while a turn, a non-idle
  Core session, live sub-agents or a background process are active, or while
  another computer that has it works in it or builds a Spec in it, without
  stopping anything. Archived missions stay readable; send and queue routes
  return 409 `MISSION_ARCHIVED` before writing anything. The manager
  constructor calls `settleOrphanedSessionCursors`, since no Core host survives
  a server restart.
- **Delete.** Soft delete requires archive (409 `NOT_ARCHIVED`); restore clears
  only `deleted_at`. The router calls `onStopped` when it stops what is live in a
  mission, which composition uses to end the terminals of its commands, and
  `onPermanentlyDeleted` after a permanent removal (including the expired-trash
  purge), which composition uses to drop the mission's resource history; missions
  never import the terminals adapter.
- **Branch** (`POST /conversations/:id/branch`, `mode: "empty" | "fork"`,
  `throughMessageId`): a new mission with the source's pin, provider, model and
  effort; fork copies the committed history through that message, attachments
  included (`AttachmentManager.copyAgentAttachments`), in one transaction. No
  pending input, provider session or Core turn transfers. A mission that another
  computer has can be forked: the new one is of this computer, and keeps only the
  names of the files that are not here.
- **Side questions** (`POST /conversations/:id/side-questions`,
  [mission-side-question.ts](runtime/mission-side-question.ts)): a one-shot,
  tool-less answer about selected text, from an empty app-owned cwd, with the
  bounded history as data. It writes no message, touches no provider session
  and records one `agent_invocations` row with `surface: 'side-question'`.
