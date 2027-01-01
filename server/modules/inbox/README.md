# inbox

Read-model behind the "Needs you" inbox (see the
[frontend feature](../../../client/src/features/inbox/README.md)). It owns no table:
every item is projected from state other capabilities already persist, one project at a time.

## Where to change behavior

| Change | Owner |
| --- | --- |
| Item vocabulary (`INBOX_KINDS`, `INBOX_ACTIONS`), ordering, id/version rules, per-project cap | [domain.ts](domain.ts) (pure) |
| Per-project source port | [ports.ts](ports.ts) |
| Collect across projects, isolate failures, cap per project (`collectInbox`) | [application.ts](application.ts) |
| One project's sources: Specs and chains, reached spend limits | [adapters/project-source.ts](adapters/project-source.ts) |
| What the Specs and chains ask of the person, read from the harness's records | [adapters/spec-source.ts](adapters/spec-source.ts) |
| Missions that stopped waiting for their provider's network, read from the app database once per request for every project (`readMissionCards`, `sharedMissionCards`) | [adapters/mission-source.ts](adapters/mission-source.ts) |
| `GET /api/inbox`; `createInboxSources` (one source per project); `readInboxSourcesInSlices` | [adapters/http.ts](adapters/http.ts), registered by [desktop-router.ts](../../desktop-router.ts) |
| Attention notification prefs (defaults, tolerant read, validated PATCH) | [attention-prefs.ts](attention-prefs.ts) (pure); `GET/PATCH /api/attention-prefs` in [desktop-router-settings.ts](../../desktop-router-settings.ts) |

## What is an item

- `stopped`: a Spec in state `stopped`, with the rule that stopped it and why (`stop`).
- `amendment`: a change to a criterion the agent asked for and the person has not answered.
- `intent`: an Intent that waits for the person's yes, or for an answer only they can give (`intent`: how its card
  stands, how many questions hold it back, and the first one with its place, so that it can be answered from here). A
  plan that is still to be agreed to is one item (`open-chain`). Not while it is read or its mission's agent is in a turn,
  nor when its mission is archived, deleted or on another computer. One from before Intents were read by themselves has
  no reading, and is not listed until somebody has it read: otherwise all of them would come out at once.
- `start`: a Spec, or a plan, the person said yes to building and whose building could not start (`start`: why, with the
  `code` a surface words by itself). It is saved, and leaves the list once it starts, or is discarded.
- `delivery`: a Spec built live whose last verification and review leave nothing
  between it and a delivery (`waits: 'word'`), or whose reviews ran out with only
  findings left (`waits: 'findings'`). Never while its agent is in a turn, or while it is going out.
- `chain`: a chain Specrails held (with its reason, and with `heldStart` when it was one of its Specs that could not
  start: which one, and the `code` a surface words by itself), or one that waits on a stopped
  Spec with others still behind it. A chain the person held themselves is not listed.
- `finished`: a plan whose Specs are all finished, for as long as something it delivered here is not merged
  (`open-chain`, `chain.standing: 'done'`, at the time it ended). One for the whole plan: a Spec that was delivered is no
  item by itself.
- `abandoned`: a Spec being built, or a launched chain between two of them, whose computer (`computer`) is not in the
  account any more and that asks nothing else. A chain whose current Spec has an item of its own adds none.
- `limit`: a reached spend limit (daily, weekly or monthly; project or app-wide),
  action `raise-limit`, with what waits behind it (`waiting`: Specs on rails and
  chains). It leaves on its own once raised or after the reset; an app-wide limit
  is listed once, under the first project.
- `mission`: a mission pinned to the project whose wait for its provider's network
  stopped (`mission_network_wait:<id>` in mode `manual`), action `open-mission`
  with a `network-wait` card. Archived and deleted missions never count.
- `engine`: Specs on rails wait for something that only the person can put right: an engine that asks to sign in or that does
  not work, or git when it has to deliver (`engine`: which one, why, and what to type in a terminal when that is enough), action
  `retry-engine`. One of the Specs asks for all that wait for the same (`asks`, in its `supervisor.json`), so it is one item, whose
  title is the id of the engine: each surface puts the name that it uses. What passes by itself is no item.

A Spec that was deleted asks nothing: its record stays on disk with all that it asked, so only a Spec whose card is on the
board is an item, and taking it out of the trash brings its items back. Its chain does not wait on it meanwhile.

What another computer builds, a Spec or a chain, is decided there and is no item here, unless that computer is not in
the account any more (`ownership.abandoned`): nobody answers there, so it is an item here, answered by going on with it on
this computer. Never a `delivery`: what was verified is only there. One that is only asleep still has it. Who left is
known from the start and without a connection, so these items never go away for a while: a Done or a Snooze is forgotten
with its item. Both are asked only of what would be listed.

## Invariants

- Project isolation: a source is bound to ONE project's state and the collector drops
  any item whose `projectId` is not its own. Nothing is cached between calls.
- Read-only, and nothing is decided here: Spec items read the harness's own records
  and read models (`specs`, `harness`).
- The desktop's Snooze / Done and unseen marks never reach the server; they are per viewer, keyed by
  item id and `version` (see the client README). Surfaces without local storage (the paired phone, MCP
  clients) share one server-side record instead (`inbox_dismissals`, [mobile-inbox.ts](../../mobile/mobile-inbox.ts)),
  keyed the same way; this read-model never filters by it.
- `version` changes whenever the underlying state changes, which re-arms a dismissed item. For a chain that waits on a
  stopped Spec that state is the stop: holding the chain or going on with it on this computer tells nothing twice.
- A broken project or a missing table costs that source only (each kind is guarded on its own); the others still answer.
- The attention prefs are one app-wide record (`desktop_settings` key `attention_notifications`); the server only
  stores and validates them and broadcasts `desktop.attention_prefs` on change. Whether to notify is decided by
  the client (`client/src/lib/attention`).

## Cost

`GET /api/inbox` reads each project a slice at a time (`readInboxSourcesInSlices`), inside
the registry's spend snapshot. Keep every read bounded by an index or a small window, never by history:

- Mission cards are read once per request for every project (`sharedMissionCards`), following the
  `mission_network_wait:` keys, not the missions' messages.
- [inbox-scale.test.ts](__tests__/inbox-scale.test.ts) holds the projection of a large synthetic app database
  to that one read and a synchronous-time budget.

Run `npx vitest run server/modules/inbox`.
