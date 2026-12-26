# specs

This module owns the specs capability and its adjacent regression tests.
Runtime files contain effectful coordination and adapters. Domain/application
subdirectories, where present, enforce inward dependency rules.

## Reviewed public entry points

- [domain/auto-check.ts](domain/auto-check.ts)
- [domain/decided-before.ts](domain/decided-before.ts)
- [domain/intent.ts](domain/intent.ts)
- [domain/intent-card.ts](domain/intent-card.ts)
- [domain/non-goals.ts](domain/non-goals.ts)
- [domain/spec-chain.ts](domain/spec-chain.ts)
- [domain/spec-delivery.ts](domain/spec-delivery.ts)
- [domain/spec-history.ts](domain/spec-history.ts)
- [domain/spec-markdown.ts](domain/spec-markdown.ts)
- [domain/spec-record.ts](domain/spec-record.ts)
- [runtime/spec-addenda-core.ts](runtime/spec-addenda-core.ts)
- [runtime/spec-history.ts](runtime/spec-history.ts)
- [runtime/spec-history-binding.ts](runtime/spec-history-binding.ts)
- [runtime/spec-models.ts](runtime/spec-models.ts)
- [runtime/spec-record-store.ts](runtime/spec-record-store.ts)
- [runtime/spec-records.ts](runtime/spec-records.ts)
- [runtime/spec-search.ts](runtime/spec-search.ts)
- [runtime/spec-title.ts](runtime/spec-title.ts)
- [runtime/ticket-list.ts](runtime/ticket-list.ts)
- [runtime/ticket-store.ts](runtime/ticket-store.ts)
- [runtime/ticket-trash-service.ts](runtime/ticket-trash-service.ts)
- [runtime/ticket-trash.ts](runtime/ticket-trash.ts)
- [runtime/ticket-watcher.ts](runtime/ticket-watcher.ts)

## The Spec of a card

A card on the board is a ticket (`runtime/ticket-store.ts`). Its **Spec** is a
record kept beside it, outside the repository, in the project's own home:
`~/.specrails/projects/<slug>/specs/<id>/spec.json`, with the same Spec as a
readable `spec.md` written on every change.

- [`domain/spec-record.ts`](domain/spec-record.ts) is the contract, pure: an Intent
  becomes a Spec when the person saves it; from then on its criteria (`C1`…) change
  only through amendments (`A1`…). Decisions (`D1`…), proofs, review findings (`R1`…)
  and the rules of a rail are added to it. Identifiers are never reused. A decision taken while building can
  take the place of earlier ones (`replaces`, `replacedBy`): the old one stays, shown as replaced, and everything
  that says what the Spec holds reads `decisionsInForce`. One of the person's gives way only to their own words. What only they can give (an address, a price, a
  legal text) is left empty by a decision marked `beforePublishing`, and `toFillIn` lists it until they say it is filled in
  or another decision replaces it. A refused
  change throws a `SpecRecordError` whose code a tool hands back as the reason.
- [`domain/intent-card.ts`](domain/intent-card.ts) is the Intent as the person agrees
  to it, pure too, on top of the record: questions with options and what each one
  writes, decisions they can turn over, what was found in the project, where the
  reading stands, and one gesture that accepts and saves (`agree`), undone while
  nothing was built (`reopenIntent`). `isSmall` is the light way of a small change and
  `carefulOf` what the person has to be told before they agree. An agent corrects it
  with `keep` and `drop`, naming only what changes. `later` is what comes after it, a line each: work
  of several builds is defined one at a time, and agreeing to the first agrees to nothing of the
  rest, so it is not in its `version`. A line goes once it is a step of its plan (`laterTaken`).
  `intentView` is how the card stands, in every
  summary of an Intent; its `version` is what a gesture sends back, so that nobody
  agrees to an Intent they have not seen. Every field is optional: `schemaVersion`
  stays 1, because a profile's other computers may run an older version.
- [`runtime/spec-record-store.ts`](runtime/spec-record-store.ts) reads and writes
  records and the project's default rules (`spec-rules.json`). An earlier version
  writes the questions of an Intent again without their options: beside them the file
  has `keptQuestions`, which it leaves alone, and reading puts back what is missing.
- [`runtime/spec-records.ts`](runtime/spec-records.ts) reads and changes the Spec of
  a card and keeps the card in step (title, text, board status). A card with no
  record is a spec from before criteria: it is read as an Intent to complete, and
  nothing is written until somebody changes it.
- Routes: [`project-router-tickets-record.ts`](../../project-router-tickets-record.ts).
  They are the person's. MCP: `specrails_specs(record)`, which the agent of a
  mission can read and never change; the rules above all.

### Defining it

An Intent is presented by its agent (`POST /spec-intents`, which opens its card the first
time a conversation presents one). A reader who was not there marks what cannot be
observed, what is missing and what would have to be guessed, and the agent settles it
before the person looks: how that goes is in [`../harness/`](../harness/README.md#defining-an-intent).
It reads everything once; afterwards only what changed. What it marks says who can settle
it (`who`): whoever builds it, or only the person, and then it is a question on the card.

With `POST /tickets/:id/record/auto-check` the person has the rest settled for them
([`domain/auto-check.ts`](domain/auto-check.ts)): criteria accepted, the recommended answers
taken, suggestions written as they are, read twice at most (once in a small change), and
saved. What only they can answer is never decided: it stops there. `autoCheck` in the record
keeps the count and every change it made.

The person says yes to it in one gesture, that saves it and starts its building when they
want (`POST /tickets/:id/record/agree`), and can take it back while nothing is done
(`undo`): [the person's yes](../harness/README.md#the-persons-yes). How its card stands and
which one they had in front (`IntentView`) come from
[`domain/intent-card.ts`](domain/intent-card.ts), the same for every screen.

What the person settled in earlier Specs is not asked again
([`domain/decided-before.ts`](domain/decided-before.ts)): the agent has it with the project,
and the reader with the Intent.

### Chains

[`domain/spec-chain.ts`](domain/spec-chain.ts) is pure: several saved Specs in order,
launched at once and built one after another. A chain adds nothing to a Spec (each
keeps its criteria, rules, gate and agent); its Specs share one checkout and branch
and end in one pull request. The record store keeps chains; building them is
[`../harness/`](../harness/) (`runtime/chain-service.ts`, `runtime/chain-build.ts`).
Routes: [`project-router-spec-chains.ts`](../../project-router-spec-chains.ts)
(`/spec-chains`, `/conversations/:conversationId/plan`).

[`domain/spec-delivery.ts`](domain/spec-delivery.ts) writes what a delivery says about
itself (the pull request description and the summary the person reads) from the Spec,
never from the agent.

### Its history

What changed in each Spec, by whom, from where and on which computer, and what it said
after each change ([`domain/spec-history.ts`](domain/spec-history.ts), pure;
[`runtime/spec-history.ts`](runtime/spec-history.ts), in the project's database: tables
`spec_histories` and `spec_changes`).

- **A version is what the person can bring back**: what the Spec asks for, how each criterion is shown, the answers, what
  was decided while defining it, how it will be seen, what comes after it and what to be careful with. Never what was
  offered or found, nor how it was read. A field that nobody wrote is not said, so an older Spec is not a change.
- **It is written where Specs are written.** `changeSpec` and the card store's
  `mutateStore` take who makes the change as their first argument. A route gets it from
  the request ([`changeAuthor`](../../caller.ts)) and never from the body. `mutateStore`
  takes `null` only for what is nobody's change: a copy that arrives, a number that moves.
- **Never attributed by guess.** The first change of a Spec that was there before keeps
  what it said until then (`baseline`). What it says when no line explains it is kept too
  (`outside`), and until then the view says `unexplained`.
- **A line that cannot be written stops nothing**: the change is done, and the log says so.
- **It follows the Spec, not its number**: a line belongs to the card's number and creation
  time, and moves with a card that is renumbered. In the trash it stays; deleted for good,
  it goes.
- **Bounds** (`HISTORY_LIMITS`): 200 lines per Spec and computer. Beyond them the oldest
  go and are counted (`older`).
- **What other computers did** arrives through [cloud-profiles](../cloud-profiles/README.md#the-history-of-a-spec).
  It is kept beside the lines of this one, with its shape checked, and is only what that
  computer says: nothing is decided from it.
- **Forgetting** erases what a line said, here and wherever another line said the same, and
  tells the other computers; that there was a change stays. It does not reach the text an
  amendment replaced (`before`), nor a `legacy-description.md`: those are the Spec.
  **Clearing** does it with every line. The Spec may still say what was erased: that is not
  found again, written down as `outside` and told, when it changes next. Nor does it come
  back with a Spec that was deleted and returns from a computer that had changed it.

Bringing a version back is [`../harness/`](../harness/README.md)
(`runtime/bring-back-service.ts`). Routes:
[`project-router-tickets-history.ts`](../../project-router-tickets-history.ts). MCP:
`specrails_specs(record)`, op `history` (anyone), `bring_back`, `forget_version` and
`clear_history` (the person).

## Ticket HTTP routes

Ticket routes are registered on the project router by
[`project-router-tickets.ts`](../../project-router-tickets.ts), which only fixes
registration order (repository-scope middleware first, trash before
`/tickets/:id`). Each sub-resource lives in a sibling `project-router-tickets-*.ts`
file: `crud` (list/board, read, create, PATCH, soft delete), `trash`, `bulk`,
`record` (the Spec of a card), `history` (what changed in it),
`build` (building a Spec, live or alone),
`attachments`, and `shared` (scope validation, ticket-id guards, Jira promotion).

## Non-goals

[`domain/non-goals.ts`](domain/non-goals.ts) is pure (pinned to zero imports):
validation and bounds of the optional ticket field `nonGoals` ("Out of scope",
schema 1.5, additive). See
[existing-project anchoring](../../../docs/internals/existing-project-anchoring.md#out-of-scope).

## Intent

[`domain/intent.ts`](domain/intent.ts) is pure (pinned to zero imports) and
byte-identical to the client copy `client/src/features/specs/lib/spec-intent.ts`
(parity test in `domain/intent.test.ts`). It owns the optional ticket field
`intent` (schema 1.5, additive, local like non-goals): problem, outcome,
hypothesis, success signals, affects, constraints and open questions — never a
solution. It validates and bounds the field and renders and parses the canonical
`intent.md`. The ⌘K spec search indexes it.

## Addenda

[`runtime/spec-addenda-core.ts`](runtime/spec-addenda-core.ts) reads the
`addenda` array a ticket may carry (change requests, review feedback,
clarifications, constraints). Nothing creates or changes them; the ticket store
keeps them readable and the mission's spec context shows them.

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes; domain/application rules remain
independent of manifest generation. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/specs` and any affected consumers.

## Recently deleted (soft delete)

`DELETE /tickets/:id` does not remove a spec: [`runtime/ticket-trash.ts`](runtime/ticket-trash.ts)
moves it to a sidecar `<store>.trash.json` next to the ticket store. The store is
shared with specrails-core, so a `deleted_at` flag inside it would leave deleted
specs visible to Core and to every direct reader; moving the entry hides it from
every list, search, API and Core read at once. Restore moves it back under the
same id (ids are never reused: `next_id` is monotonic) and re-adopts the children
a deleted epic orphaned when they are still parentless. Its record stays in its folder
meanwhile, and nothing changes it: `changeSpec` refuses a Spec whose card is not on the
board, and it is no longer the one its mission is about.

- Crash safety: delete writes the trash entry before removing the live spec and
  restore removes the entry after re-inserting, so a crash leaves a spec in both
  places, never in neither. A live spec is never overwritten by its trash copy.
- Retention: 30 days. [`runtime/ticket-trash-service.ts`](runtime/ticket-trash-service.ts)
  purges expired entries at project start, every 6 hours, and when the trash is
  listed. A permanent removal (purge or "Delete permanently") also removes the
  spec's attachments; a soft delete keeps them so Undo is lossless.
- Jira: a spec delete never wrote to Jira (Jira-backed specs use "Move to"), so a
  delete followed by a restore is invisible to it. Label-only edits hold their
  outbound `update` for the 10 s undo window (`enqueueHeldUpdate` in
  `server/jira/jira-db.ts`): an edit undone inside the window collapses with it
  and Jira never sees the transient value.
- Missions are soft-deleted separately: `agent_conversations.deleted_at`
  (desktop DB migration 37), see [agent chat routes](../missions/runtime/agent-chat-router.ts).
- HTTP: `GET /tickets/trash`, `POST /tickets/:id/restore`,
  `DELETE /tickets/trash/:id` ([API reference](../../../docs/internals/api-reference.md)).
