# missions

This capability owns the mission surface: the conversation with the in-app
agent, its composer, the run strip, split panes, mission windows, the
workspace side panes beside the conversation (Rails, Code, Analytics, Specs)
and the client state behind them. Shared rendering primitives, API origin/auth
and the project cache stay outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/AgentBrowserCaptureHost.tsx](components/AgentBrowserCaptureHost.tsx)
- [components/AgentModeSurface.tsx](components/AgentModeSurface.tsx)
- [components/AgentRuntimeSelector.tsx](components/AgentRuntimeSelector.tsx)
- [components/AgentWorkspaceSidebar.tsx](components/AgentWorkspaceSidebar.tsx)
- [components/MissionAttentionMark.tsx](components/MissionAttentionMark.tsx)
- [components/MissionConversationMenu.tsx](components/MissionConversationMenu.tsx)
- [components/MissionOpenRequests.tsx](components/MissionOpenRequests.tsx)
- [components/MissionWindowAction.tsx](components/MissionWindowAction.tsx)
- [components/MissionWindowBindings.tsx](components/MissionWindowBindings.tsx)
- [components/MissionWindowSurface.tsx](components/MissionWindowSurface.tsx)
- [components/NewMissionButton.tsx](components/NewMissionButton.tsx)
- [components/agent-options.ts](components/agent-options.ts)
- [components/run-primary.tsx](components/run-primary.tsx)
- [components/useEngineChoice.ts](components/useEngineChoice.ts)
- [context/AgentChatContext.tsx](context/AgentChatContext.tsx)
- [context/AgentWorkspaceContext.tsx](context/AgentWorkspaceContext.tsx)
- [context/MissionExtensionsContext.tsx](context/MissionExtensionsContext.tsx)
- [context/MissionSessionsContext.tsx](context/MissionSessionsContext.tsx)
- [context/MissionSplitViewsContext.tsx](context/MissionSplitViewsContext.tsx)
- [context/MissionWindowsContext.tsx](context/MissionWindowsContext.tsx)
- [hooks/useAgentLive.ts](hooks/useAgentLive.ts)
- [hooks/useCopyFeedback.ts](hooks/useCopyFeedback.ts)
- [hooks/useMissionPlaceSync.ts](hooks/useMissionPlaceSync.ts)
- [hooks/useMissionReplyNotifications.ts](hooks/useMissionReplyNotifications.ts)
- [hooks/useOpenMission.ts](hooks/useOpenMission.ts)
- [lib/agent-api.ts](lib/agent-api.ts)
- [lib/message-intents.ts](lib/message-intents.ts)
- [lib/mission-elsewhere.ts](lib/mission-elsewhere.ts)
- [lib/mission-input.ts](lib/mission-input.ts)
- [lib/mission-plan-row.ts](lib/mission-plan-row.ts)
- [lib/mission-run-state.ts](lib/mission-run-state.ts)
- [lib/mission-search.ts](lib/mission-search.ts)
- [lib/mission-terminal-actions.ts](lib/mission-terminal-actions.ts)
- [lib/mission-windows.ts](lib/mission-windows.ts)
- [lib/turn-work.ts](lib/turn-work.ts)
- [lib/workspace-mission.ts](lib/workspace-mission.ts)
- [lib/workspace-plan.ts](lib/workspace-plan.ts)

## Feature dependencies

- [analytics](../analytics/README.md)
- [background](../background/README.md)
- [browser](../browser/README.md)
- [cloud-profiles](../cloud-profiles/README.md)
- [code](../code/README.md)
- [projects](../projects/README.md)
- [provider-quota](../provider-quota/README.md)
- [providers](../providers/README.md)
- [rails](../rails/README.md)
- [schedule](../schedule/README.md)
- [settings](../settings/README.md)
- [specs](../specs/README.md)
- [terminals](../terminals/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/missions`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

## State

[AgentChatContext](context/AgentChatContext.tsx) is a thin provider composing
focused hooks in [context/agent-chat/](context/agent-chat/) (core state,
sending, WebSocket events, resync, conversation list/loader/actions/settings,
unread and attention marks, compose drafts); its context value and memo
dependencies are part of the contract. The open mission heals itself after
missed events: focus, visibility, a system resume
([`useConversationResync`](context/useConversationResync.ts)) and a WS reconnect
re-read the persisted transcript, which is authoritative, without overwriting a
newer event.

Selecting a mission ([`useOpenMission`](hooks/useOpenMission.ts)) moves the
active project to the mission's pinned project when it is registered and
differs ([`resolve-mission-project-switch.ts`](lib/resolve-mission-project-switch.ts)).

### Missions of shared projects

A mission of a project in a cloud profile is on every computer of the person, and one of them has
it (`AgentConversation.elsewhere` says which, when it is not this one). There it is written; here it
is read, renamed, archived, marked as favourite, deleted and forked.

- **A mission that goes on in another one is put away.** What it defined is left to build alone, in a
  conversation of its own: the server archives it (`server/continued-mission.ts`) and says where it goes on
  (`continuedIn`), and `MissionOpenRequests` puts that one in front of whoever had it open. It stays while its
  agent works, when the person wrote in it meanwhile, and when something else of it is pending; undoing brings it back.
- **What arrives is not a reply.** `agent_conversation_changed` means that something of the mission
  came from another computer or that it changed hands:
  [`useSharedMissions`](context/agent-chat/useSharedMissions.ts) forgets what was kept of it and
  reads it again, with the resync of the open mission and one read of the list for a burst. It never
  marks unread or notifies. Rows that say the same stay the same objects (`keepingRows`), so nothing
  of them is drawn again and the person stays where they were reading; a read that had left before
  the change is repeated (`changeVersionsRef`).
- **One seam for a mission that changes hands**: `setMissionPlace(id, elsewhere | null)`, after
  "Continue here" and after any write refused with `409 mission-elsewhere`
  ([`mission-elsewhere.ts`](lib/mission-elsewhere.ts)). The refusal is not told as a failure: the
  box that takes the place of the composer says who has it. A message that was refused goes back to
  the draft, also when the same change of hands emptied the queue. What was being written there for its agent goes on in
  the composer once the mission is here (`useWrittenHere`), when the composer shows its draft and this window has the mission:
  otherwise it would be written over, and it waits.
- **What can be asked from here** is asked in that box, when that computer accepts it: a message for its agent, the answers to its questions and to
  interrupt it ([`MissionOrders`](../cloud-profiles/components/MissionOrders.tsx)). It is not written in the transcript here: it comes back
  with the rest. Where it is done, the message says where it was written (`by_order`).
- **Nothing of it runs or waits here**: it has the mark of its computer in the lists instead of the
  lamp and the attention dot (which it keeps when that computer is not in the account any more: nobody answers there),
  "Active" leaves it out, and its Spec is a calm entry of the run strip (a decision once that computer left, if it waits for one).
  In the transcript nothing that needs its session is offered (answers, going on after a limit or an
  outage, sub-agents, a workspace plan, what is queued).
- **Files stay where they were attached**: `remote_files` are their names, shown as chips that open
  nothing.

## The conversation while its agent works

Everything that an agent says along a turn is a message of its own, with one line for the work between them
([what a turn says and does](../../../../server/modules/missions/README.md#what-a-turn-says-and-does)). What is open has from its
first word the id of the row that it becomes, so it is one element from then on: nothing is swapped when it ends.

- **One list** ([`transcriptItems`](lib/transcript-list.ts), pure): the rows and what is open, in the order of their time, each with
  its place in its turn. [`MissionTranscript`](components/MissionTranscript.tsx) draws it; the pieces of a turn are closer together
  than two turns, a line of work closest to the words above it, and the time and the actions of an answer go once, under the last
  thing said, when the turn is over. What Specrails tells the agent by itself is a line; of several in a row that nobody
  answered, as when what the agent needs is not there, only the last one is drawn.
- **What is going on is not React state.** The open pieces, what the status line says and the messages that wait live by
  conversation in [`live-store.ts`](lib/live-store.ts) (provided through [`LiveStoreContext`](context/LiveStoreContext.ts)). Read it
  through [`useAgentLive.ts`](hooks/useAgentLive.ts), which says what each hook is woken by: `useActiveLive()`, `usePieceText(id)`,
  `usePieceCalls(id)`, `useIsStreaming()`, `useActiveQueued()`, `useStreamingConversationIds()`, `useQueuedCounts()`,
  `useIsConversationStreaming(id)`. The flat `isStreaming` / `streamingText` / `queuedMessages` fields on `useAgentChat()` exist only
  for test mocks.
- **By id and by offset.** A text that grows says where each part goes: what is held is ignored, and when something is missing the
  mission is read again. A piece with its row is closed, and an ended turn is over: what comes late changes nothing. An answer to a
  read is right up to when it was asked for, and never takes away what was heard since.
- **The rhythm** ([`reveal.ts`](lib/reveal.ts), pure; its cases are in [`written-text-cases.json`](lib/__tests__/written-text-cases.json), which Companion follows
  too): what arrives comes out word by word over 200 ms, and an answer that comes whole at a thousand characters a second, in one second at
  most. It is counted in time and not in frames.
  The end changes nothing: what is left goes on coming out. [`text-flow.ts`](lib/text-flow.ts) keeps the order, one thing after
  another. Whole at once: what was there when the mission was opened, a window that nobody sees, less motion.
- **Markdown that is being written** ([`live-markdown.ts`](lib/live-markdown.ts), pure): a mark whose meaning is not known yet is held
  back and one that is open is closed, so nothing painted is taken back. The words of a link are read while its address comes, and then
  they are the link. Only the last chunk is parsed again ([`stream-markdown-blocks.ts`](lib/stream-markdown-blocks.ts)); a long list has
  several.
- **The line of work** ([`TurnLines`](components/TurnLines.tsx), words in [`turn-work.ts`](lib/turn-work.ts)): `Read 4 files · ran 3
  commands · 1 failed · 34s`, with colour only for what failed, and while a call runs, what it is
  ([`tool-label.ts`](lib/tool-label.ts)). Sub-agents are told by their card ([`placeSubagents`](lib/mission-sessions.ts)), so the line
  that launched them tells only what was done beside them, and is not drawn when that is nothing. It opens its calls
  ([`AgentToolCalls`](components/AgentToolCalls.tsx), model in [`tool-activity.ts`](lib/tool-activity.ts)): name, short arguments,
  duration, input, output, and the diff of an edit. The ones that this window has not seen are read from Core's journal; where it is
  not, the line is plain text.
- **What Specrails says to the agent** is not a message of the person: a quiet line
  ([`AgentAutomaticTurn`](components/AgentAutomaticTurn.tsx)) says what it is about ("Specrails · The checks failed") and opens its
  text, also while it waits. What each is about comes from its key
  ([`automatic-turns.ts`](../../../../server/modules/missions/runtime/automatic-turns.ts)), and its words are `automaticTurn.*` in `agent.json`.
- **The status line** ([`MissionStatusLine`](components/MissionStatusLine.tsx), decided in [`mission-status.ts`](lib/mission-status.ts),
  pure): working, writing or thinking, what is true now and not the last tool, with the time of the turn. It is there from the moment
  a message is sent until the last word is out. Each word stays long enough to be read: what comes and goes before that is not said,
  except that it is stopping and that there is no connection, which are said at once. A message that takes two seconds to reach the
  server is said to be on its way. Its cases are in [`status-word-cases.json`](lib/__tests__/status-word-cases.json), for Companion too.
- **Following the end** ([`follow-end.ts`](lib/follow-end.ts), [`useFollowEnd`](hooks/useFollowEnd.ts)): the end stays in view, in the same
  frame, until the person goes up, with whatever they do it and however little: the wheel, the keys, the bar, the focus, a search. Whoever
  is reading above is not moved, and a button says how many messages are new. A text that comes whole and does not fit is read from its
  beginning: it is followed only until its first line is at the top, and there it lets go ([`followed.ts`](lib/followed.ts), pure; its
  cases are in [`followed-cases.json`](lib/__tests__/followed-cases.json), which Companion follows too).
- **Screen readers** hear one region ([`MissionAnnouncements`](components/MissionAnnouncements.tsx)): that the agent works, each thing said
  once it is whole, and how the turn ended. The transcript is a `role="log"` that is not live.

### What it may cost

A word that arrives draws again only the message it is of.

- **One commit for each frame**, of the open message and nothing else. Aggregates keep their identity while unchanged, so lists never
  re-render for a text. No React state per token in a WS handler: even a bailed-out `setState` is an urgent update that can starve
  the mission being opened. The text of a mission out of view is kept and wakes nobody.
- **Opening.** Rows come in an interruptible render, the newest first and then the ones before them a few at a time, so that a long
  history never blocks the switch and no frame of it is long ([`drawn-rows.ts`](lib/drawn-rows.ts)). Every row that is drawn has its own
  height from then on (no `content-visibility`): one that is a guess until it is near moves what is read when its turn comes, and WebKit,
  which the app for Mac draws with, does not make up for it. From 250 rows the older ones are in a virtual list
  ([`MissionVirtualTranscript`](components/MissionVirtualTranscript.tsx), `@tanstack/react-virtual`), and the last ones, which grow and are
  read most, always outside it: a mission opens at its end, whatever its length. Find-in-page, selection and screen readers only have the
  rows that are drawn, which is why that list does not begin earlier: opening costs the same with 60, 210 or 250.
- **Revisits are instant.** The provider keeps a stale-while-revalidate snapshot of recent missions and exposes
  `prefetchConversation(id)` for sidebar hover and focus.
- **Invariants** (guarded by [`streaming-store-regressions.test.tsx`](components/__tests__/streaming-store-regressions.test.tsx)): a read that
  comes late revives nothing; interactive cards in settled rows read `useIsConversationStreaming`; a revalidation keeps optimistic
  rows the server has not echoed (`retainOptimisticRows`).
- **Measure** with [`perf-streaming-concurrency.test.tsx`](components/__tests__/perf-streaming-concurrency.test.tsx) and
  [`transcript-virtualization.perf.test.tsx`](components/__tests__/transcript-virtualization.perf.test.tsx); their bounds are regression
  tests (`PERF_OUT=file.json` dumps the numbers).

### Notices and place

- **Reply notifications.** [`useMissionReplyNotifications`](hooks/useMissionReplyNotifications.ts)
  announces "<mission> replied" through the app's attention pipeline unless the
  person is watching that mission; it reads the screen through refs at event time.
- **Place sync.** [`useMissionPlaceSync`](hooks/useMissionPlaceSync.ts) acts on
  the real URL and never reads a trailing router state as Back/Forward.

## The run strip

What a mission builds shows in ONE place: the strip above the composer
([`AgentRunStrip`](components/AgentRunStrip.tsx), pure model in
[`mission-run-strip.ts`](components/mission-run-strip.ts)). Its runs come from
the mission extensions ([`MissionExtensionsContext`](context/MissionExtensionsContext.tsx));
the Spec extension (`SPEC_MISSION_EXTENSIONS` in `features/specs`) supplies the
Spec and its plan.

- The strip shows the most urgent run (waiting for you › failed › running ›
  paused) unless the person holds another; a held strip is never swapped. State
  is a shape per state, never color alone.
- A primary action appears only when the run's card DECLARES it through
  [`run-primary.tsx`](components/run-primary.tsx) (`RunPrimaryButton` /
  `useRunPrimary`). A `local` action runs in one click; an `outward` one is never
  fired from the strip: it opens the card's panel with focus on its own control.
- The strip owns the mission's one polite live region. An extension with
  `useRunAttention` drives the mission list's attention mark app-wide; otherwise
  the strip reports it while mounted (`reportRunAttention`).
- Shortcuts are conversation-scoped ([`run-strip-keys.ts`](components/run-strip-keys.ts)):
  ⌥R jumps to the strip, ⌥[ / ⌥] switch runs outside text fields.
- A card that opens by itself leaves the keyboard to whoever is writing; **Esc** in the
  composer closes it before it interrupts the turn, and so it does when nothing has the keyboard, as after a
  button that is gone. One whose run goes on in the conversation behind (`autoFoldToken`) folds by itself, once.

Things that happened in the mission are one event line each
([`AgentRunEventLine`](components/AgentRunEventLine.tsx)).

## Conversation and composer

- Messages are `article`s named by author. Each thing that the agent said can be
  copied by itself (its button comes with the pointer or the focus); the time and
  the other actions are under the last one.
- What the agent asks is answered under the last thing said, when it works no more, not even on its own, or at any moment in a
  mode that steers. The reply names its question (`questionId`): one that comes late does not go, and the window says so and reads
  the mission again. What they have decided since by another way than the conversation (`answeredAt` of its mode) is asked no more.
- Pictures are seen as pictures ([`AgentAttachments`](components/AgentAttachments.tsx)): small in the message of the person who
  attached them, and where the agent says them when it shows one by the path of a file
  ([`written-pictures.ts`](lib/written-pictures.ts)). Each has its place from the start, with one height, and pressing it opens it
  whole. One that its message does not have says its name, and one of the internet is a link with its words: the page asks nobody for
  what a text says. The cases are in [`written-picture-cases.json`](lib/__tests__/written-picture-cases.json), for Companion too.
- A block with one command has Run ([`RunCommandButton`](components/AgentMessage.tsx)). All the commands of a mission run in one
  terminal, the one that the terminal button and Cmd+J open, so that what one leaves (a variable, a folder) is there for the
  next ([`mission-command-runs.ts`](lib/mission-command-runs.ts)). A box under the block shows what it writes
  ([`MissionCommandOutput`](components/MissionCommandOutput.tsx)): Stop is Ctrl-C and, pressed again, by force; Run while it goes
  on starts it again; "Open in terminal" makes a tab of that same terminal, also when the command has ended. How a shell takes
  them is in the [terminals module](../../../../server/modules/terminals/README.md).
- A table that is wider than the conversation moves sideways in its own frame, which takes the focus then, so that the arrows
  move it too ([`WrittenTable`](components/WrittenTable.tsx)).
- The composer editor has a stable accessible name (`composer.ariaLabel`); the
  placeholder is visual only. A turn the agent runs on its own
  (`backgroundTurn`) makes the composer busy like a Desktop turn.
- The composer is in the same place in every mission: the row of Git under it is there before what it says is known. What
  goes away with the focus on it (Stop, the button to the end) gives it to the composer ([`useFocusToComposer`](hooks/useFocusToComposer.ts)).
- In a mission of a project a busy send steers into the running turn at its next
  tool boundary (`takesWhatIsAdded` in [`mission-input.ts`](lib/mission-input.ts), the
  same rule as the server); `/queue` leaves it for the next turn, as in a mission
  without a project. While a Spec is built in the conversation, the Zap button
  beside Send is the explicit Interrupt. A repeat the server reports
  (`duplicateOf`) leaves no second bubble.
- Quiet rows never mark the mission unread: delivery heals (`mission-healed`)
  and what a Spec built alone waited for (`rail-wait`, one row for each wait, which the
  server writes again when it is over) render as [`AgentMissionHealthLine`](components/AgentMissionHealthLine.tsx);
  a `session-handoff` row as
  [`AgentSessionHandoffLine`](components/AgentSessionHandoffLine.tsx); a
  `session-summary` row as
  [`AgentSessionSummaryCard`](components/AgentSessionSummaryCard.tsx).
- The `@ # /` palette is the editor's listbox and, like the `+` menu, flips
  below its anchor when there is little room (`useComposerPopoverPlacement`).
- A mission has no permission setting: it is built live or alone, and a
  destructive action on Specrails asks the person (server-enforced).
- The per-mission plan reminder lives in the header ⋮ menu ▸ Advanced
  ([`MissionPlanReminderPanel`](components/MissionPlanReminderPanel.tsx)).

### Keys, slash commands and mentions

Chords live in [`composer-keys.ts`](lib/composer-keys.ts): Enter sends, ⇧↵ adds
a line, ⌘↵ sends with a menu open, Esc interrupts with a short Undo
(`INTERRUPT_GRACE_MS`; a second Esc stops at once), ↑ at the start edits the
last queued message, ⌘K focuses the pane's composer (`focusShortcut`), or the field that writes to the computer that has the mission.

Slash commands ([`slash-commands.ts`](lib/slash-commands.ts)) run an existing
capability instead of becoming a message; each has an MCP v2 twin:

| Command | Does | MCP v2 |
| --- | --- | --- |
| `/model [name]` | switches the model (no name: opens the picker) | `specrails_missions(update, model)` |
| `/effort [level]` | sets the effort (no level: opens the picker) | `specrails_missions(update, effort)` |
| `/plan` | opens the Plan pill | `specrails_missions(get, fields:["plan"])` |
| `/compact`, `/fresh` | Start fresh with a summary | `specrails_missions(renew)` |
| `/interrupt [message]` | stops the turn now; with a message: an interrupt delivery while a Spec is built, else stop then send | `specrails_missions(abort)` / `send deliveryMode:"interrupt"` |
| `/steer message`, `/queue message` | the delivery of a busy send | `specrails_missions(send, deliveryMode)` |
| `/cost` | prints the cost panel above the composer | `specrails_missions(cost)` |
| `/help` | prints commands, keys and mention syntax | `specrails_system(help)` |

`/help` and `/cost` print into
[`ComposerCommandPanel`](components/ComposerCommandPanel.tsx). Anything else
starting with `/` is sent exactly as typed.

`@` mentions insert `contextRefs` chips ([`agent-context-palette.ts`](lib/agent-context-palette.ts));
`@spec:` and `@file:` (also `@archivo:`) narrow the palette to one kind, with
fuzzy matching after direct matches ([`fuzzy-match.ts`](lib/fuzzy-match.ts)).
`@file` asks the mission's own search (`GET /api/agent/conversations/:id/files`:
the checkout of the Spec being built, else the project's repositories). Dragging
a row from the Specs pane onto the composer inserts the same reference
([`agent-spec-drag.ts`](lib/agent-spec-drag.ts)); the pane hides referenced
Specs until their chips are removed or the draft is sent.

### Usage and Start fresh

The usage pill ([`AgentUsagePill`](components/AgentUsagePill.tsx)) shows the
tokens the mission's agents processed (or the cost for per-token billing) with
a bar per agent, and turns amber / red when the conversation of the agent at
work (`mainContextAgent`) passes 75% / 90% of its window. Data: the server's
`agent_usage` push ([`mission-usage.ts`](lib/mission-usage.ts)). Its panel offers
**Start fresh with a summary**
([`AgentSessionRenewAction`](components/AgentSessionRenewAction.tsx)): inline
confirmation, a running state, known refusals (`MISSION_BUSY`,
`MISSION_IN_INTENT`, …) explained in the person's language, disabled while a
turn runs.

## Split layout

Several missions can show side by side. The arrangement is a pure binary split
tree ([`mission-split-tree.ts`](lib/mission-split-tree.ts)), owned per window by
[`MissionSplitViewsContext`](context/MissionSplitViewsContext.tsx).

- **Never remount a live pane.** [`MissionSplitLayout`](components/MissionSplitLayout.tsx)
  renders one flat list of panes and positions each with absolute boxes from the
  tree; moving, resizing, maximizing or stacking only changes a box (a hidden
  pane is `visibility: hidden` + `inert`), so transcripts, drafts, streams and
  embedded browser frames keep their state.
- **Minimum size** is `MIN_PANE_SIZE` (360 × 240); drawn ratios are clamped
  (`fitTree`) without changing the stored ones. When the tree cannot fit, panes
  stack behind a tab strip.
- **Dividers** ([`MissionSplitDivider`](components/MissionSplitDivider.tsx))
  write boxes directly during a drag (no React render) and commit once on
  release; they are keyboard-operable separators.
- **Controls**: [`MissionPaneLayoutMenu`](components/MissionPaneLayoutMenu.tsx)
  per pane, [`MissionConversationMenu`](components/MissionConversationMenu.tsx)
  in the sidebar, shortcuts in [`mission-split-keys.ts`](lib/mission-split-keys.ts).
- **Side panes** never squeeze the conversation under 360px and overlay it like
  a drawer on narrow surfaces ([`mission-side-pane.ts`](lib/mission-side-pane.ts),
  CSS container queries). Resizing a side pane blocks text selection and
  restores it on every exit path.
- **Persistence**: the main window stores the tree in localStorage under
  `specrails-desktop:mission-split:v1`
  ([`mission-split-storage.ts`](lib/mission-split-storage.ts)); per window, not
  per project. Mission windows keep their layout in memory. Closing a pane never
  stops or deletes its mission.

## Archive, selection and side questions

- **Archive.** [`agent-api.ts`](lib/agent-api.ts) exposes `ArchiveScope`
  (`active`, `archived`, `all`) and archive/unarchive helpers; conflicts keep
  `MISSION_LIVE`, `NOT_ARCHIVED` or `MISSION_ARCHIVED` on `ApiResponseError`.
  The scope persists as `specrails-desktop:missionArchiveScope`; each scope
  keeps its own cache. Mutations update caches only after server success.
  Archived missions show a restore notice instead of the composer; drafts are
  kept.
- **Selection.** [`MissionSelectionMenu`](components/MissionSelectionMenu.tsx)
  offers, for selected transcript text, Ask about this, a new mission (from
  scratch or forked through that message, `branchAgentConversation`) and Add to
  mission. The menus of a mission that another computer has fork it whole
  ([`useForkMission`](hooks/useForkMission.ts)). A fork shows inherited cards disabled; they never join its run strip.
- **Ask about this** ([`MissionAskDialog`](components/MissionAskDialog.tsx)) is a
  side conversation through `askAboutSelection`. Nothing is persisted; the
  mission's conversation and provider session are untouched.
