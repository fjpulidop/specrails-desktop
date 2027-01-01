# specs

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/SpecComparePicker.tsx](components/SpecComparePicker.tsx)
- [components/SpecElsewhereMark.tsx](components/SpecElsewhereMark.tsx)
- [components/SpecMissionRuns.tsx](components/SpecMissionRuns.tsx)
- [components/SpecStateBadge.tsx](components/SpecStateBadge.tsx)
- [components/SpecsBoard.tsx](components/SpecsBoard.tsx)
- [components/TicketDetailModal.tsx](components/TicketDetailModal.tsx)
- [components/intent-card/KeptAgreements.tsx](components/intent-card/KeptAgreements.tsx)
- [components/spec-chain/ChainCard.tsx](components/spec-chain/ChainCard.tsx)
- [components/spec-chain/ChainChip.tsx](components/spec-chain/ChainChip.tsx)
- [components/spec-panel/CommandsElsewhere.tsx](components/spec-panel/CommandsElsewhere.tsx)
- [components/spec-panel/ProjectSpecRulesSection.tsx](components/spec-panel/ProjectSpecRulesSection.tsx)
- [components/spec-panel/RailFacts.tsx](components/spec-panel/RailFacts.tsx)
- [components/spec-panel/RailWait.tsx](components/spec-panel/RailWait.tsx)
- [components/spec-panel/SpecLaunchDialog.tsx](components/spec-panel/SpecLaunchDialog.tsx)
- [components/spec-panel/SpecRulesEditor.tsx](components/spec-panel/SpecRulesEditor.tsx)
- [components/spec-panel/StandingPill.tsx](components/spec-panel/StandingPill.tsx)
- [components/spec-panel/spec-actions.ts](components/spec-panel/spec-actions.ts)
- [components/spec-panel/spec-conversation.ts](components/spec-panel/spec-conversation.ts)
- [components/spec-panel/spec-words.ts](components/spec-panel/spec-words.ts)
- [context/TicketDetailModalContext.tsx](context/TicketDetailModalContext.tsx)
- [hooks/useRetry.ts](hooks/useRetry.ts)
- [hooks/useSpecChains.ts](hooks/useSpecChains.ts)
- [hooks/useSpecNotifications.ts](hooks/useSpecNotifications.ts)
- [hooks/useSpecRails.ts](hooks/useSpecRails.ts)
- [hooks/useSpecSummaries.ts](hooks/useSpecSummaries.ts)
- [hooks/useTickets.ts](hooks/useTickets.ts)
- [lib/bulk-actions.ts](lib/bulk-actions.ts)
- [lib/bulk-report.ts](lib/bulk-report.ts)
- [lib/refusal-words.ts](lib/refusal-words.ts)
- [lib/spec-history.ts](lib/spec-history.ts)
- [lib/spec-intent.ts](lib/spec-intent.ts)
- [lib/spec-record-api.ts](lib/spec-record-api.ts)
- [lib/spec-record.ts](lib/spec-record.ts)
- [lib/spec-retries.ts](lib/spec-retries.ts)
- [lib/spec-sort.ts](lib/spec-sort.ts)
- [lib/spec-summaries-store.ts](lib/spec-summaries-store.ts)
- [lib/specs-view-tier.ts](lib/specs-view-tier.ts)
- [lib/ticket-status-moves.ts](lib/ticket-status-moves.ts)
- [lib/trash-api.ts](lib/trash-api.ts)
- [lib/works-alone.ts](lib/works-alone.ts)
- [types/spec-sort.ts](types/spec-sort.ts)

## Feature dependencies

- [analytics](../analytics/README.md)
- [browser](../browser/README.md)
- [cloud-profiles](../cloud-profiles/README.md)
- [code](../code/README.md)
- [missions](../missions/README.md)
- [projects](../projects/README.md)
- [providers](../providers/README.md)
- [schedule](../schedule/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## The Spec panel

A mission defines an Intent; the person's yes makes it a Spec; one agent builds it, live in the
conversation or alone on a rail. [`SpecPanel`](components/spec-panel/SpecPanel.tsx) is the one view
of a Spec, for the person and for the agent alike, wherever it opens: above the composer through
[`SpecMissionRuns`](components/SpecMissionRuns.tsx) (one run-strip entry per Spec), in the board's
[`TicketDetailModal`](components/TicketDetailModal.tsx), and under a conversation's plan
([`PlanPanel`](components/spec-chain/PlanPanel.tsx)).

- **Intent** ([`IntentCard`](components/intent-card/IntentCard.tsx)): one thing to read and one to press. How it stands
  (`summary.intent`) is worked out by the server and never here. What the card says is pure ([`lib/intent-card.ts`](lib/intent-card.ts)):
  the criteria are listed as the yes leaves them, with what the recommended answers would write; a question that does not wait
  for the person goes with what the agent decided. The page drawn to agree on how it looks is never folded: a small change and a
  closed step of a plan show it too. What another hand added or reworded since they last looked says so, with
  what it said before ([`use-fresh-parts.ts`](components/intent-card/use-fresh-parts.ts)). The yes stays in sight at the foot of
  what scrolls ([`use-foot.ts`](components/intent-card/use-foot.ts)), so when something new has not been in front of them a press
  shows it, and the next one goes on ([`use-noticed.ts`](components/intent-card/use-noticed.ts)). After the yes, criteria change only
  by amendment.
- **What they write on it** ([`lib/card-drafts.ts`](lib/card-drafts.ts), [`use-intent-acts.ts`](components/intent-card/use-intent-acts.ts)):
  kept by field and outside the card until the Spec says it, so it outlives the card, the mission and the yes. A field says the
  Spec while nobody writes in it, and opening it writes nothing. A change names what it is about (the question as it was asked,
  the words of the option), never only its place. What was about something that has gone since is given back to them
  ([`Unplaced`](components/intent-card/Unplaced.tsx)).
- **The yes** ([`useAgreement`](hooks/useAgreement.ts), [`lib/agreement-store.ts`](lib/agreement-store.ts)): it can be given before
  what they typed is written or Auto Check has read it. Specrails holds it while it is read (`kept` in the standing): the same one
  here, on the phone and in words, whether a window is open or not. A window holds it only for what Specrails cannot know: what
  they are still writing, and what they have to decide first, which opens the launch dialog with it. When they begin to change
  something, the one that Specrails holds comes back here before the change gets there, and goes again with it. It is not sent,
  and they are told with the way back to the card, when a question needs them, when the card says something else than what they
  had in front (`seen`), or when something is marked that they had not seen. Each press has a name, so sending it again is not
  another yes, and a double click counts once ([`use-one-press.ts`](components/intent-card/use-one-press.ts)). What is done to one
  Intent or plan goes in the order they did it (`inTurn`). [`KeptAgreements`](components/intent-card/KeptAgreements.tsx), mounted
  once in each window, goes on with it wherever they are by then.
- **Auto Check** ([`AutoCheckReport`](components/spec-panel/AutoCheckReport.tsx)): what it settled in the person's place stays with
  the Spec. A plan has one for all of its Intents ([`PlanAutoCheck`](components/spec-chain/PlanAutoCheck.tsx)).
- **Saved / building / stopped / delivered** ([`SpecSections`](components/spec-panel/SpecSections.tsx)):
  criteria and how each stands, what is left before a delivery, verification, review, decisions,
  amendments, rules and limit use. Whatever waits for the person is one row each at the top
  ([`SpecPersonTasks`](components/spec-panel/SpecPersonTasks.tsx)); the agent decides none of it. Of a Spec whose computer
  is not in the account any more they are read without their buttons, a delivery left out (`abandonedTasks`), and one that is
  half built needs the person too (`abandonedNeedsPerson`): see [cloud-profiles](../cloud-profiles/README.md).
- **Being started.** From the moment somebody asks for the building until its checkout is ready (`summary.starting`, and `starting` of a
  chain) every surface says that it is starting and offers nothing else. Built with them, the panel over the conversation folds: what
  goes on is behind it. One that could not start opens it again with why.
- **Ready to deliver, built with them.** Its agent asks for the word in the conversation, beside where to see the result, so the panel
  does not open over it: the strip has the button.
- **Rules.** [`SpecLaunchDialog`](components/spec-panel/SpecLaunchDialog.tsx) sends a Spec to a rail with
  its rules ([`SpecRulesEditor`](components/spec-panel/SpecRulesEditor.tsx)); every Spec starts from the
  project's ([`ProjectSpecRulesSection`](components/spec-panel/ProjectSpecRulesSection.tsx), in project
  settings). Only the person changes rules: the agent has no path to them.
- **Where.** Both launch dialogs ask it when another computer of the person can build it
  ([`WhereToBuild`](components/spec-panel/WhereToBuild.tsx)). What is being built on another one can be answered, delivered, stopped, discarded and
  built again there from its panel ([`SpecOrders`](components/spec-panel/SpecOrders.tsx)) and its chain held or launched
  ([`ChainOrders`](components/spec-chain/ChainOrders.tsx)). How that works is in [cloud-profiles](../cloud-profiles/README.md#asking-another-computer).
- **A rail that waits** for what its agent needs (`SpecStanding.wait`, `RailRow.wait`) says when it is tried again and has
  **Retry**, which tries everything that waits for the same ([`RailWait`](components/spec-panel/RailWait.tsx)): in its panel,
  in Rails, in its chain and, when only the person can put it right, in the [inbox](../inbox/README.md). What was asked is kept
  by Spec ([`lib/spec-retries.ts`](lib/spec-retries.ts), [`useRetry`](hooks/useRetry.ts)), so each of them says the same: that it
  is being tried, for a minute, and then when it was. What its provider answered is shown as it came, under the wait and under
  the stop, and decides nothing here.
- **A Spec that left its rail** because the person wrote to its agent goes back by itself (`goesBack`): the foot of the panel
  says when, and has both ways, to keep it with them and to give it back now.
- **Stop.** The person stops a build from the menu of its panel, live or alone. What its agent did stays.
- **Commands from elsewhere.** What another computer or a phone wrote and a launch would run is listed in the launch dialog
  of a Spec or a chain, and launching accepts it; so does the panel of a Spec whose proof is not accepted yet
  ([`CommandsElsewhere`](components/spec-panel/CommandsElsewhere.tsx)). What is accepted is what was on the screen: what
  came after that goes on waiting.
- **History** ([`SpecHistory`](components/spec-panel/SpecHistory.tsx)): what changed, who did it, from where and on
  which computer, at the end and closed. It is read only while it is open ([`useSpecHistory`](hooks/useSpecHistory.ts)).
  A line whose text is kept opens [`SpecVersionDialog`](components/spec-panel/SpecVersionDialog.tsx): what the Spec said
  then next to what it says now, and what the server says would come out of bringing it back, of making a new Intent
  with it or of forgetting it. Where another computer has the Spec it is only read. Its words are in
  [`spec-history-words.ts`](components/spec-panel/spec-history-words.ts): a code this version does not know is left out.
- **Words.** The server answers in codes; [`spec-words.ts`](components/spec-panel/spec-words.ts) words them
  in the app's language (stop reasons, supervisor lines, limits), and [`lib/refusal-words.ts`](lib/refusal-words.ts) why something
  was refused or could not start.
- **Actions** run one at a time ([`spec-actions.ts`](components/spec-panel/spec-actions.ts)); a refusal is
  told with its reason, a failure of Specrails itself never as the person's fault.

## Data

- [`lib/spec-record.ts`](lib/spec-record.ts): the client mirror of the server's Spec record
  (`server/modules/specs/domain/spec-record.ts`) and what the screen derives from it. Pure.
- [`lib/spec-history.ts`](lib/spec-history.ts): the same for its history. Pure.
- [`lib/spec-record-api.ts`](lib/spec-record-api.ts) (`specApi`): every Spec call (`/tickets/:id/record/*`,
  `/tickets/:id/history`, `/tickets/:id/build/*`, `/spec-records`, `/spec-rails`, `/spec-chains`, `/spec-rules`,
  `/conversations/:id/spec` and `/plan`). Answers are done, refused (`SpecRefusal`, with the reason and
  what the person can do) or a Specrails failure. Long work (deliver, verify, review) is polled with `untilDone`.
- Shared stores, one read per Spec or project for every surface, kept current by `spec_record_updated` /
  `spec_chain_updated` frames: [`spec-standing-store.ts`](lib/spec-standing-store.ts)
  ([`useSpecStanding`](hooks/useSpecStanding.ts)), [`spec-summaries-store.ts`](lib/spec-summaries-store.ts)
  ([`useSpecSummaries`](hooks/useSpecSummaries.ts)), [`spec-chains-store.ts`](lib/spec-chains-store.ts)
  ([`useSpecChains`](hooks/useSpecChains.ts)) and [`spec-rails-store.ts`](lib/spec-rails-store.ts)
  ([`useSpecRails`](hooks/useSpecRails.ts)). Keep React out of the stores. The chains of a project where another
  computer builds are read again too when what the cloud says of it changes: whether they work depends on it being seen.
  What moves without a frame (time, spend, the last line of a supervisor) is read again on a slow clock, by whoever shows it
  ([`useKeptCurrent`](hooks/useKeptCurrent.ts)).
- [`SpecStateBadge`](components/SpecStateBadge.tsx), the lamp of a card, says of a Spec built alone what Rails says of it.
- [`useSpecNotifications`](hooks/useSpecNotifications.ts): tells the person when a rail delivered, a Spec
  stopped or an amendment waits for them (the wording is pure and tested alone).
- [`lib/spec-intent.ts`](lib/spec-intent.ts) is a byte-identical copy of `server/modules/specs/domain/intent.ts`
  (the ticket's optional `intent` field); the parity test lives on the server.

## Chains

A chain is several Specs built alone one after another
([`spec-chain/`](components/spec-chain/ChainCard.tsx)). While any of them is still an Intent it is a plan, and
[`PlanCard`](components/spec-chain/PlanCard.tsx) shows its steps, what is theirs to decide and what was decided in all of them,
and one yes for the whole. Afterwards [`ChainCard`](components/spec-chain/ChainCard.tsx)
launches, holds, renames, dissolves and reorders what has not started, and takes the yes back while nothing is built;
[`AddToChainDialog`](components/spec-chain/AddToChainDialog.tsx) adds a Spec to one or starts one;
[`ChainLaunchDialog`](components/spec-chain/ChainLaunchDialog.tsx) sets the rules once for every Spec that
has not started. Where nothing can be built yet, because nobody has committed anything, the card of an Intent, a plan, a
Spec and a chain say so before they press, and make the first commit
([`use-cannot-build.ts`](components/spec-panel/use-cannot-build.ts),
[`use-chain-cannot-build.ts`](components/spec-chain/use-chain-cannot-build.ts)). A conversation's plan is its newest unfinished chain, or its newest one once it is finished: its mission
goes on saying how it ended, what is not merged and where it is, until the conversation goes on with another Spec. What
the conversation goes on with while the plan is not finished has an entry of its own in the strip, beside it. While the Spec that a chain is at waits, the chain
says for what, in its card and in the strip of its mission (`chainPause`): nothing of it goes on meanwhile.

## Board toolbar

The Specs half of Board mode composes its header from
[`components/ui/board-toolbar`](../../components/ui/board-toolbar.tsx):

- Row 1: [`SpecSearchField`](components/SpecSearchField.tsx) (ephemeral, `/` to focus,
  matching via [`lib/spec-search.ts`](lib/spec-search.ts)),
  [`SpecFiltersPopover`](components/SpecFiltersPopover.tsx) (labels),
  [`SpecsDisplayControls`](components/SpecsDisplayControls.tsx) (sort + view) and New spec
  (it starts a mission). In the narrowest window the search has a line of its own under them.
- Row 2: [`SpecStatusFilter`](components/SpecStatusFilter.tsx), a radiogroup that
  collapses `full → compact → menu` by measured width and never scrolls.
- Row 3 (only while narrowed): [`SpecActiveFilters`](components/SpecActiveFilters.tsx).

Width tiers come from [`useElementWidth`](../../hooks/useElementWidth.ts); a `null`
width (jsdom) always means the roomiest tier. Search is never persisted.

## Multi-select, bulk actions and saved views

The board is multi-select when its host passes `bulk` ([`SpecBulkHandlers`](lib/bulk-actions.ts));
without it cards stay plain buttons.

- **Selection model** ([`lib/board-selection.ts`](lib/board-selection.ts), pure): `x` toggles the
  focused card, ⌘/Ctrl-click toggles, Shift-click selects a range inside ONE column (the active
  bucket or the Done bucket; a range never crosses them), ⌘/Ctrl+A selects the focused column,
  Esc clears. `SpecsBoard` handles the keys only for events that start inside the board (menus and
  dialogs are portalled out of it) and never while typing. A selection holds only specs the board
  shows: a filter, a delete or a move that hides one drops it, and a project switch clears it.
  The list containers are `role="listbox"` + `aria-multiselectable`, cards `role="option"` +
  `aria-selected` (only while selectable), with a hover/focus checkbox ([`SpecSelectCheckbox`](components/SpecSelectCheckbox.tsx)).
- **Bulk bar** ([`SpecsBulkBar`](components/SpecsBulkBar.tsx), `role="toolbar"`, arrow-key roving):
  Move to, Label, Priority, Delete, Clear. It only hands ids to the host's handlers; it never reaches
  the network. Menus open upwards (`DropdownMenuContent side="top"`). Nothing is launched in bulk.
- **One handler per item, one Undo per batch.** `useTickets` exposes `bulkDelete`,
  `bulkUpdateStatus`, `bulkUpdatePriority` and `bulkUpdateLabels`. Each runs the SAME per-spec
  mutation (`deleteTicket`, `updateTicketStatus`, ...) sequentially with `{ collect, refresh: false }`:
  the per-spec call hands its undo to the batch instead of toasting, the list is refetched once, and
  ONE `pushUndo` reverses everything that succeeded (in reverse order, each spec to ITS previous
  value). Failed specs are returned in `BulkResult.failed`; `reportBulk` ([`lib/bulk-report.ts`](lib/bulk-report.ts))
  turns that into a single toast (quiet when an Undo toast already says it; one warning with counts
  on partial failure).
- **Moves by hand.** A card follows its Spec: its menu, the picker (`m`), the bulk bar, ⌘K and a drag offer
  only what `cardMoves` ([`lib/ticket-status-moves.ts`](lib/ticket-status-moves.ts)) says its Spec allows, the
  same rule as the server's `followCardMove`; several cards get the moves they share. Every move offers
  Undo but the closing of a Spec, which is not opened again.
- **Saved views** ([`lib/spec-views.ts`](lib/spec-views.ts), [`SpecsViewsMenu`](components/SpecsViewsMenu.tsx)):
  status selector + labels + sort + density (never the search text), named,
  per project, in `localStorage` under `specrails-desktop:spec-views:<project>` (try/catch,
  best-effort). Save current, apply, rename, update from the board, delete, copy link. A link is
  `?p=<project>&view=<id>` (`VIEW_PARAM` in `lib/places.ts`): it is NOT a place. The board applies the
  view, then removes the param in the same replace that mirrors the status params; picking a view
  never pushes history. A link for another project waits for that project; an unknown id shows a toast.
- **⌘K.** `SpecsBoard` registers the `selection` palette surface: Select all in column, Clear
  selection, Save current view and Switch view always; Move / Label / Priority / Delete only while
  specs are selected, all through the same handlers as the bar.

Run the adjacent tests with `npm run test --prefix client -- src/features/specs`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.
