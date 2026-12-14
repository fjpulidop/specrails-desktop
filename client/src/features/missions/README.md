# missions

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

Mission workspace panes (Jobs, Specs, Analytics and Files) use 48 px headers.
Their resize handles sit inside the left edge across the full pane height so
the pane's overflow clipping does not hide the drag target. Maximizing a pane
hides its resize handle until it is restored.
During pointer resizing, native text selection is blocked and the resize cursor
stays active. Completion, cancellation, focus loss and unmount restore the prior
selection and cursor styles.

The Specs pane animates newly received specs with a brief slide, fade and accent
glow, respecting `useReducedMotion`. Initial loads and status updates do not
replay the entrance. Dragging a row onto the mission composer inserts the same
inline reference used by the context palette. The pane subscribes to that
mission's composer draft and hides referenced specs until their chips are removed
or the draft is sent; the backlog and counters remain unchanged. Drops validate
the source mission and project, preserve existing text/references and ignore
duplicate specs. Cancelling a drag never removes a row.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/AgentActivityChip.tsx](components/AgentActivityChip.tsx)
- [components/AgentBrowserCaptureHost.tsx](components/AgentBrowserCaptureHost.tsx)
- [components/AgentMessage.tsx](components/AgentMessage.tsx)
- [components/AgentModeSurface.tsx](components/AgentModeSurface.tsx)
- [components/AgentModelSelector.tsx](components/AgentModelSelector.tsx)
- [components/AgentPrDecisionPill.tsx](components/AgentPrDecisionPill.tsx)
- [components/AgentRailLaunchCard.tsx](components/AgentRailLaunchCard.tsx)
- [components/AgentRunStrip.tsx](components/AgentRunStrip.tsx)
- [components/AgentToolbarSelector.tsx](components/AgentToolbarSelector.tsx)
- [components/AgentUsagePill.tsx](components/AgentUsagePill.tsx)
- [components/AgentWorkspaceSidebar.tsx](components/AgentWorkspaceSidebar.tsx)
- [components/CostBreakdownDetails.tsx](components/CostBreakdownDetails.tsx)
- [components/MissionConversationMenu.tsx](components/MissionConversationMenu.tsx)
- [components/MissionModeBadge.tsx](components/MissionModeBadge.tsx)
- [components/MissionOpenRequests.tsx](components/MissionOpenRequests.tsx)
- [components/MissionWindowAction.tsx](components/MissionWindowAction.tsx)
- [components/MissionWindowBindings.tsx](components/MissionWindowBindings.tsx)
- [components/MissionWindowSurface.tsx](components/MissionWindowSurface.tsx)
- [components/MobileInstallConflictHelp.tsx](components/MobileInstallConflictHelp.tsx)
- [components/MobileLockedDeviceHelp.tsx](components/MobileLockedDeviceHelp.tsx)
- [components/MobileSigningHelp.tsx](components/MobileSigningHelp.tsx)
- [components/NewMissionButton.tsx](components/NewMissionButton.tsx)
- [components/agent-run-failure.ts](components/agent-run-failure.ts)
- [components/mission-run-strip.ts](components/mission-run-strip.ts)
- [components/run-primary.tsx](components/run-primary.tsx)
- [context/AgentChatContext.tsx](context/AgentChatContext.tsx)
- [context/AgentWorkspaceContext.tsx](context/AgentWorkspaceContext.tsx)
- [context/MinimizedChatsContext.tsx](context/MinimizedChatsContext.tsx)
- [context/MissionExtensionsContext.tsx](context/MissionExtensionsContext.tsx)
- [context/MissionSessionsContext.tsx](context/MissionSessionsContext.tsx)
- [context/MissionWindowsContext.tsx](context/MissionWindowsContext.tsx)
- [hooks/useAgentLive.ts](hooks/useAgentLive.ts)
- [hooks/useAgentRefActions.ts](hooks/useAgentRefActions.ts)
- [hooks/useMissionPlaceSync.ts](hooks/useMissionPlaceSync.ts)
- [hooks/useMissionReplyNotifications.ts](hooks/useMissionReplyNotifications.ts)
- [hooks/useOpenMission.ts](hooks/useOpenMission.ts)
- [lib/agent-api.ts](lib/agent-api.ts)
- [lib/agent-refs.ts](lib/agent-refs.ts)
- [lib/device-windows.ts](lib/device-windows.ts)
- [lib/mission-cost.ts](lib/mission-cost.ts)
- [lib/mission-run-state.ts](lib/mission-run-state.ts)
- [lib/mission-search.ts](lib/mission-search.ts)
- [lib/mission-usage.ts](lib/mission-usage.ts)
- [lib/mission-windows.ts](lib/mission-windows.ts)
- [lib/mobile-signing.ts](lib/mobile-signing.ts)
- [lib/workspace-mission.ts](lib/workspace-mission.ts)

## Feature dependencies

- [agents](../agents/README.md)
- [analytics](../analytics/README.md)
- [background](../background/README.md)
- [browser](../browser/README.md)
- [builder](../builder/README.md)
- [chat](../chat/README.md)
- [code](../code/README.md)
- [delivery](../delivery/README.md)
- [jobs](../jobs/README.md)
- [loops](../loops/README.md)
- [projects](../projects/README.md)
- [provider-quota](../provider-quota/README.md)
- [providers](../providers/README.md)
- [rails](../rails/README.md)
- [recovery](../recovery/README.md)
- [settings](../settings/README.md)
- [specs](../specs/README.md)
- [terminals](../terminals/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Structure of the large surfaces

[AgentChatContext](context/AgentChatContext.tsx) is a thin provider that composes focused hooks in
[context/agent-chat/](context/agent-chat/) (core state, sending, WebSocket events, resync, conversation
list/loader/actions/settings, unread and attention marks, compose drafts); its context value and memo
dependencies are part of the contract. [AgentPrDecisionCard](components/AgentPrDecisionCard.tsx) renders from
`usePrDecisionCardModel` in [components/pr-decision-card/](components/pr-decision-card/), which composes action,
CI-fix, run-control, confirm and focus hooks with one section component per card state; the card keeps one root
element so its DOM node and focus survive state changes.

## Runs in a mission: one strip, a history of events

A mission shows its live runs in ONE place: the run strip above the composer
([`AgentRunStrip`](components/AgentRunStrip.tsx), model in
[`mission-run-strip.ts`](components/mission-run-strip.ts)). It shows one run at
a time — the most urgent (waiting for you › failed › running › paused) unless
the person holds another (picked in the switcher, panel open, or focus inside
the strip) — as a status mark (a shape per state, never color alone), the
current step in plain words, progress (several runs), elapsed time and billed
cost (`—` until billed, `*` when partial). A held strip is never swapped: a
run that starts needing the person meanwhile gets a "needs you" mark in the
switcher and a polite announcement. A primary action appears only when the
run needs the person and is DECLARED by the run's card through
[`run-primary.tsx`](components/run-primary.tsx) (`RunPrimaryButton` /
`useRunPrimary`: id, label, kind, handler — no DOM reading). A `local` action
(Resume, Back to Intent, Mark done) runs in one click in place; an `outward` one
(Create PR, Publish, Reopen, Approve, Launch, retry delivery, and Relaunch and
Recover because they spend money on a new run) is never fired from the strip:
it opens the panel with focus on the card's own control. Clicking the strip opens that card as a panel
anchored above the strip (not a modal: Esc or a click in the conversation
closes it, focus returns to the strip). The cards stay mounted while hidden and
report the run's step and vitals to the strip. The strip owns the mission's
ONE polite live region (the extension's `ConversationDock` speaks through its
`announce`). Its "+N" menu has roving focus (arrows, Home/End, Esc back to the
button); switcher entries carry their full name and state as accessible name
and tooltip; a partial cost's `*` is also said in words. Extensions add their runs
through `useLiveRuns` (Intent) and name steps through `describeRun`; a live run
can hear its panel close (`onPanelClose(reason)`: `escape` for Esc,
`collapse` for a click outside, the toggle or another run — Intent's hand-off
treats only `escape` as "Not yet"), can keep its card's primary on the strip in
a calm tone (`wantsPrimary`), and a run with a `mode`
keeps the mode's icon as its mark in every state, badged with the state's
shape. The switcher marks each run with the same per-state shape (never color
alone), and a strip with one run still shows its name. An extension run in a
`decision` or `failed` tone feeds the mission list's attention dot like a
delivery; calm states never do. An extension that provides `useRunAttention`
(Intent) derives that attention app-wide for every listed mission, so the dot is
live and clears with the mission closed, and the strip leaves those runs to
it; otherwise the strip reports them while mounted (`reportRunAttention`). Every run primary (the
strip's, the hand-off Launch, the card primary, Intent's Start) shares ONE
recipe, `PRIMARY_ACTION_SHAPE` / `PRIMARY_ACTION` in `run-primary.tsx`.
Keyboard shortcuts are conversation-scoped (`run-strip-keys.ts`): ⌥R jumps to
the strip of the mission you are in (again: details), Esc returns, ⌥[ / ⌥]
switch runs outside text fields, ←/→ move along the switcher, and a row
control may claim a letter with `data-strip-key` that works only while the
strip has focus (Intent's P and H).

The history never repeats what is live: each milestone is one event line
([`AgentRunEventLine`](components/AgentRunEventLine.tsx)) in its chronological
slot — "Launched on Rail 1", "Rail 1 failed: …", "Back to Intent", "Entered /
Left Intent" — that opens the run. A settled Implement run keeps its card in the
history; a settled Intent → Spec run is an outcome line that expands its card
(the Intent's closing summary is the full card of that story). Extension modes
(Intent) are named on the composer (placeholder always; the chip on the empty
composer and in the floating panel — the inline dock leaves it to the mission
header) in the
mode's own color (`MissionModeBadge.accent`; Intent: `--color-accent-intent`),
on its agent turns (`useTurnMark`) and on the strip mark (`MissionLiveRun.mode`), next to the
mission title and on the mission list ([`MissionModeBadge`](components/MissionModeBadge.tsx)),
where a dot with words also marks missions waiting for a decision
(`attentionConversationIds`).

## The intent card

Assistant messages carrying a fenced `intent-draft` block (intent-mode) render
[`AgentIntentDraftCard`](components/AgentIntentDraftCard.tsx) through
[`agent-intent-draft.ts`](components/agent-intent-draft.ts) (last valid snapshot,
lenient tail, streaming placeholder; payload rules from the shared
`specs/lib/spec-intent.ts`). The two readings are one-click replies on the
newest card only and never mid-turn; a `ready` card offers Delegate (a reply)
and, when an extension provides `IntentExplore`, Explore with equal weight.
Stored `problem-frame` blocks keep rendering as the legacy framing card.

## Conversation and composer

The transcript is a `role="log"` (additions only, never `aria-live`, so streamed
frames stay silent); a separate polite status next to it says only the turn
boundaries ("Agent is working…" / "Agent replied"). Run announcements stay with
the strip. Messages are `article`s named by author. Scrolled up while something
arrives, the view offers a "New messages" pill that returns to the bottom; a
mission that opened at the bottom keeps landing there through late layout.

The composer editor has a stable accessible name (`composer.ariaLabel`; the
placeholder is visual only and follows the state: no provider › steer ›
queue › extension mode › reply in a mission › new-mission invitation). A turn
the agent runs on its own (MissionSessions `backgroundTurn`) makes the composer
busy like a Desktop turn (queue placeholder, Stop). In Intent a busy send steers
into the running turn (it reads it at its next step, nothing is cut); the small
Zap button beside Send is the explicit, secondary Interrupt. A pick of the same
option twice within 10 s is one answer, and a send the server reports as a
repeat (`duplicateOf`) leaves no second bubble or chip. Delivery heals and
automatic continuations (`mission-healed`, `mission-auto-continue` rows) render
as one quiet expandable line ([`AgentMissionHealthLine`](components/AgentMissionHealthLine.tsx))
and never mark the mission unread; the per-mission autonomy settings live in the
header ⋮ menu ▸ Advanced ([`MissionAutonomyPanel`](components/MissionAutonomyPanel.tsx)). The
`@ # /` palette is the editor's listbox (`aria-controls`,
`aria-activedescendant`) and, like the `+` menu, flips below its anchor when
there is less than 240px above it (`useComposerPopoverPlacement`). The `+` menu
is a keyboard menu (arrows, Home/End, Esc back to the trigger); the git strip's
branch list walks with the arrows and Enter checks out the first match.
Entering Autonomous from the tier ladder never happens on ⇧⇥ alone:
[`useGuardedTierCycle`](hooks/useGuardedTierCycle.ts) asks with a toast, and a
second ⇧⇥ while it is pending skips back to Observe. Alt+1…9 picks the newest
message's suggested reply while the box is empty. On-accent glyphs use
`text-background` (`text-destructive-foreground` on Stop) so they read in every
theme.

An Intent session renewed at a plan-step boundary leaves a `session-handoff`
row: one quiet "Continued in a fresh session" line
([`AgentSessionHandoffLine`](components/AgentSessionHandoffLine.tsx)) that
expands to the handoff the new session started from, never an unread mark.
A paused Intent's handoff (reason `pause` / `resume`, setting `resumeWith`)
reads "Handoff saved for when the Intent resumes" instead.

## Live turn state and rendering performance

A streamed token must never re-render anything but the text it extends. The rules:

- **Live turn state is not in React state.** Streamed text, tool chips and queued
  inputs live per conversation in an external store
  ([`live-store.ts`](lib/live-store.ts), provided by `AgentChatProvider` through
  [`LiveStoreContext`](context/LiveStoreContext.ts)). `useAgentChat()` carries none
  of it (its legacy `isStreaming` / `streamingText` / `queuedMessages` /
  `streamingConversationIds` / `liveByConversation` fields exist only so isolated
  tests can mock the chat with a flat shape). Read it through
  [`hooks/useAgentLive.ts`](hooks/useAgentLive.ts): `useActiveLive()` (the streaming
  tail only), `useIsStreaming()`, `useActiveQueued()`, `useStreamingConversationIds()`,
  `useQueuedCounts()`, `useIsConversationStreaming(id)`. Aggregates keep their
  identity while their content is unchanged, so lists never re-render per token.
- **Frame batching.** `appendStream` buffers tokens: the open mission folds them in
  once per animation frame (a timer covers hidden windows), missions out of view every
  500 ms. The first token of a turn flips `isStreaming` at once (sidebar dot, composer).
  Any state transition (`patch`) folds the buffer in first, so order is never inverted
  and no token is lost or duplicated. Text-only changes notify only that conversation's
  subscribers; aggregates wake on structural changes (streaming flag, tools, queue).
- **The open mission renders in three layers**
  ([`AgentConversationView`](components/AgentConversationView.tsx)): settled rows
  (memoised, `content-visibility` for older ones), the `LiveTail` (the only part that
  re-renders per frame) and the composer/run strip. The transcript is a
  `useDeferredValue` of the committed messages and mounts windowed (newest 24 rows, the
  rest backfilled in a transition while keeping the distance to the bottom), so opening
  a long mission paints header, composer and the latest rows first. A mission saved
  mid-history renders everything straight away to restore its scroll. A long streamed
  answer renders as settled markdown chunks plus the live tail
  ([`stream-markdown-blocks.ts`](lib/stream-markdown-blocks.ts)); settled messages
  always render whole.
- **Revisits are instant.** `AgentChatProvider` keeps a stale-while-revalidate snapshot
  of the last 12 missions opened, shares one in-flight read per mission, and exposes
  `prefetchConversation(id)` (sidebar rows call it on hover/focus/press). WS rows that
  arrive while a mission is away are replayed over its snapshot. Opens that carry an
  `AbortSignal` (window transfer, restore) always read fresh.
- **Do not touch React state per token in a WS handler.** Even a `setState` that
  bails out is an urgent update: it restarts the interruptible render of the mission
  being opened and can starve it under a busy background stream. `markUnread` keeps a
  ref for "already unread"; `MissionSessionsContext` ignores user-turn tokens.
- **Reply notifications.** `useMissionReplyNotifications` (main window) announces "<mission> replied" on
  `agent_done` / `agent_turn_done` through the app's attention pipeline (`lib/attention`, category `question`),
  unless the person is watching that mission: the primary view or a visible split pane in Mission mode, the open
  floating chat in Board mode, or its own detached window (the host's `desktop_focus_state` says which window
  has the focus). It reads the screen through refs at event time and never touches React state per event.
- **Place sync.** With the browser router the History API moves at once while the
  router's React state commits as a transition. `useMissionPlaceSync` acts on the real
  URL and never reads a trailing router state as Back/Forward, so a cached revisit is
  not pulled back to the mission just left.
- **Invariants the store depends on** (guarded by
  [`streaming-store-regressions.test.tsx`](components/__tests__/streaming-store-regressions.test.tsx)):
  a snapshot read (a hover prefetch included) is stamped with the WS event version it
  started at and never writes live state if any event arrived since; the `LiveTail`
  lingers until the deferred transcript has painted the turn's final row (hand-off in
  one commit, no blank frame); interactive cards in settled rows (option chips aside)
  read the conversation's streaming flag through `useIsConversationStreaming`, so old
  rows stay memoised yet an old Intent offer is disabled mid-turn; a mission reopened
  mid-history lays rows out fully (no `content-visibility` estimates under a restored
  scroll offset); a revalidation keeps the optimistic `local-u-` / `err-` rows the
  server has not echoed (`retainOptimisticRows`) and drops them once the persisted copy
  arrives. `lib/auth.ts` read-sharing is invalidated on every WS event.
- **Very long missions are virtualised.** Past `VIRTUALIZE_AFTER_ROWS` (250) rows the
  settled transcript renders through
  [`MissionVirtualTranscript`](components/MissionVirtualTranscript.tsx)
  (`@tanstack/react-virtual`): only rows near the viewport mount, each is measured as it
  mounts (cards, markdown, images), a row growing above the viewport keeps the reading
  position, and the list stays pinned to the bottom while the person is there. The same
  `renderRow` draws both lists; silent bookkeeping rows take no slot. Once a mission
  crosses the line it stays virtualised for that view (no windowing/backfill there), and
  the log gets `aria-live="off"` (rows mounting on scroll are not news; the polite status
  still says the turn boundaries). Shorter missions keep the windowed first paint and
  `content-visibility`. Limits: the browser's find-in-page and a text selection only see
  mounted rows; a card focus that targets an unmounted row does nothing.
  Measured with the synthetic 5 000-row fixture
  ([`transcript-virtualization.perf.test.tsx`](components/__tests__/transcript-virtualization.perf.test.tsx)):
  12 rows mounted instead of 5 000, 6 markdown parses on open instead of 2 500, settled in
  ~1.5–2.6 s instead of ~42 s, longest main-thread block ~0.4–0.7 s instead of ~34 s.
- **Not adopted, on measurement:** a Web Worker for markdown (parse is ~20 % of a
  streaming frame after chunking; AST transfer would cost more than it saves) and keeping the
  mission surface mounted behind `<Activity>` while the Board shows (measured slower on
  both switches: the hidden tree still renders). Revisit if a profile shows parse or
  layout dominating again.
- **Measure** with `client/src/features/missions/components/__tests__/perf-streaming-concurrency.test.tsx`
  (jsdom: render counts, markdown parses, lag; `PERF_OUT=file.json` dumps the numbers).
  Its bounds are regression tests. Real-browser numbers come from a production build
  driven by Playwright against a mock API/WebSocket.

Run the adjacent tests with `npm run test --prefix client -- src/features/missions`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

Selecting a mission from the sidebar (`hooks/useOpenMission.ts`) moves the app's active
project to the mission's pinned project when it is registered and differs from the current
one (`lib/resolve-mission-project-switch.ts`); Home and unregistered pins leave it unchanged.

## Split layout: several missions side by side

The mission surface can show several missions at once. The arrangement is a
pure binary split tree ([`lib/mission-split-tree.ts`](lib/mission-split-tree.ts)):
a leaf is a pane (`PRIMARY_PANE`, the window's primary mission, or a
conversation id) and a split divides its box `row` (side by side) or `column`
(stacked) with the first child's share as `ratio`. Its operations (split beside,
remove with the parent collapsing and focus going to the nearest pane of the
sibling, move beside / toward a side or along an edge, swap, replace, set a
ratio by path, equalize by pane weight, fit to a size, neighbour lookup, prune,
parse) are immutable and unit tested.

[`MissionSplitViewsContext`](context/MissionSplitViewsContext.tsx) owns the
window's layout. The original API is unchanged (`conversationIds` in the order
panes were added, `primaryVisible`, `focusedId` with `null` = primary,
`composerFocusId`, `open`, `close`, `closePrimary`, `showPrimary`, `focus`,
`focusExisting`); it adds `tree`, `maximizedId`, `visiblePaneIds`, `openBeside`,
`closePane`, `focusPane`, `move`, `swap`, `setRatio`, `equalize`,
`toggleMaximize`. `open(id)` splits the focused pane to the right when that
pane can hold two panes side by side, else below (else right, and the layout
stacks). Maximize is a view state: the tree is untouched.

- **Never remount a live pane.** [`MissionSplitLayout`](components/MissionSplitLayout.tsx)
  renders ONE flat list of panes in the order they were added and positions
  each with absolute percentage boxes computed from the tree. Moving, swapping,
  resizing, maximizing or stacking only changes a pane's box (a hidden pane is
  `visibility: hidden` + `inert`, still mounted, scroll kept), so transcripts,
  drafts, streams and embedded browser frames are never remounted or moved in
  the DOM. A recursive flex render was rejected: React cannot move an element
  to a new parent without remounting it. Extra panes are memoised; a window
  resize re-renders the layout only when a ratio clamp or the stacked mode
  changes.
- **Minimum size** is 360 × 240 px per pane (`MIN_PANE_SIZE`; 360 is the
  conversation column's own minimum). Drawn ratios are clamped to it
  (`fitTree`) without changing the stored ratios, so a wider window brings the
  chosen layout back. Menu actions whose result would not fit are disabled
  with the reason as their title.
- **Narrow windows stack.** When the tree cannot fit at the minimum size, the
  panes stack: a tab strip (`role="tablist"`, arrows/Home/End) picks the pane
  shown, the others stay mounted and inert. Chosen over slivers or a scrolling
  canvas because every pane keeps its composer usable.
- **Dividers** ([`MissionSplitDivider`](components/MissionSplitDivider.tsx)):
  1px hairline, 8px hit area, `col-resize` / `row-resize`. A drag captures the
  pointer, keeps the grab offset, writes the panes' boxes directly (one write
  per animation frame, no React render) and commits once on release, snapping
  to one half within 24px. Release, cancel, lost capture, window blur, a hidden
  page, a move without buttons and unmount all end it; Escape restores the
  committed layout. A transparent full-window shield covers frames (the
  browser pane) during the drag. Keyboard: `role="separator"` with
  `aria-orientation`/`aria-valuenow` (percent), arrows ±2 %, Shift ±10 %, Home
  centres; double-click equalizes that split.
- **Controls.** Each pane header (and the empty primary pane) has
  [`MissionPaneLayoutMenu`](components/MissionPaneLayoutMenu.tsx) on the shared
  `DropdownMenu`: Split right / Split down (the newest missions not on screen,
  archived and detached ones excluded), Move left/right/up/down, Swap with,
  Maximize/Restore, Equalize panes, Close pane. The sidebar's
  [`MissionConversationMenu`](components/MissionConversationMenu.tsx) offers
  Split view (the default side), Open to the right and Open below. Dragging a
  mission from the sidebar onto a pane edge is not implemented (follow-up).
- **Shortcuts** ([`lib/mission-split-keys.ts`](lib/mission-split-keys.ts), with
  two or more panes, not inside dialogs, code editors, terminals or workspace
  side panes): ⌥⌘] / ⌥⌘[ next/previous pane, ⌘⇧↵ maximize/restore, ⌥⌘=
  equalize, ⌥⌘W close the focused pane; Ctrl+Alt / Ctrl+Shift+Enter off macOS,
  where Ctrl+Alt chords are ignored while typing (AltGr). Splitting with a
  palette-picked mission has no shortcut: the menus cover it.
- **Workspace side panes** (Jobs, Code, Analytics, Specs) never squeeze the
  conversation under 360px (`max-w: 100cqw - 360px` on the surface container)
  and, on a surface under 680px, overlay it from the right like a drawer
  ([`lib/mission-side-pane.ts`](lib/mission-side-pane.ts)): CSS container
  queries, so a divider drag never measures or renders them.
- **Persistence.** The main window stores the tree (ratios included) in
  localStorage under `specrails-desktop:mission-split:v1`
  ([`lib/mission-split-storage.ts`](lib/mission-split-storage.ts), validated on
  read, storage optional; the default single pane clears the key). Per window,
  not per project: missions are global and opening one may switch the active
  project, which must not swap the layout. Native mission windows keep their
  layout in memory only. Restored panes whose mission is missing from the first
  loaded list, or archived, are dropped; later a pane goes only when its
  mission was listed and then disappears or gets archived, so a list fetched
  before a fresh fork existed never closes it. Maximize is not persisted.
- **Primary switch** (unchanged behaviour): a mission already in a pane leaves
  it (or takes a hidden primary pane's place), a hidden primary pane comes back
  on a real switch, focus returns to the primary. Places, Back/Forward and
  `?mission=` still track the primary pane only.
- **Integrations.** Reply notifications count only visible panes (a pane behind
  a maximized one or a stacked tab is not on screen); the run strip shortcuts
  skip inert panes; panes cannot detach to native windows (the primary owns
  that); closing a pane never stops or deletes its mission.

## Archive API

The global mission API exposes required nullable `archivedAt`, `ArchiveScope`
(`active`, `archived`, `all`), a scoped list defaulting to Active, and encoded-ID
archive/unarchive POST helpers returning the conversation. Mission conflicts
retain `MISSION_LIVE`, `NOT_ARCHIVED` or `MISSION_ARCHIVED` and HTTP status in
`ApiResponseError`; transport and not-found failures propagate normally.

Scope is provider-owned and persisted as `specrails-desktop:missionArchiveScope`.
Invalid or unavailable storage defaults to Active. Each scope loads lazily and
keeps its own cache for immediate revisits; generation checks ignore obsolete
responses. Uncached requests expose loading separately from a successful empty
list; failed refreshes retain useful rows and expose error/retry. Favorites are
never pruned against scoped or limited responses.

Archive/restore mutations update loaded scope caches only after server success,
invalidate snapshots and obsolete list/history responses, and preserve favorite
membership, drafts and active metadata. A refusal leaves selection and history
unchanged. Archiving the open mission selects the next active row (previous at
the end), loading Active if needed, or opens the empty Mission state through
existing window ownership guards. Archived snapshots refuse context sends.

The shared composer replaces message/attachment entry with a localized restore
notice for archived snapshots on inline, floating and window surfaces. Stored
text and attachment drafts remain available after restore; history stays readable.

## Reuse selected conversation text

`MissionSelectionMenu` wraps the committed transcript. A text selection opens
**Start a separate mission** (From scratch / With context · Fork) and **Add to
mission**. Right-click and Shift+F10 open the same menu; arrows, Home/End and
Escape support keyboard navigation. Selections crossing panes, queued messages
or the live stream are refused. A selection ending at the start of the next
message still belongs to the previous message.

Sending captures the source mission's send closure and a stable admission ID,
keeps the composer draft, and uses the normal send/queue path. A failed retry
reuses that ID. From scratch reads the source settings and uses the existing
conversation creation API; only Fork requires the new server snapshot endpoint.
If the running server lacks that endpoint, the menu shows the shared version
mismatch error and preserves the selection and drafts without creating a mission.
Both save only the
selected text in the new composer draft, then adds a split pane and focuses its
composer. Existing panes keep their keys, transcripts and scroll state. The
floating panel shares the root split provider so it can open the same layout.

**Ask about this** (first item) opens [`MissionAskDialog`](components/MissionAskDialog.tsx),
a `wide` modal for a side conversation about the selection, in the spirit of a
"by the way" question. It shows the quoted selection (collapsed past 280
characters), the side thread rendered with the mission markdown styles, a
composer (Enter sends, Shift+Enter adds a line, an empty question asks for a
plain explanation), a rail running state, the provider's error with Retry, and
the model used. Each question calls `askAboutSelection` with the newest whole
Q&A pairs that fit the server bounds. Nothing is persisted: closing aborts an
in-flight question and discards the thread, and the mission's own conversation,
composer and provider session are untouched. Focus starts in the composer and
returns to the transcript on close.

A fork shows its source title and renders inherited assistant/system cards in
disabled fieldsets. Inherited proposals and deliveries never join the new
mission's active run strip, and inherited option shortcuts cannot send replies.
Uploaded files and text drafts from the original composer are never adopted.

## Tool activity in the transcript

The turn in flight shows its tool calls as compact rows above the streamed text
([`AgentToolCalls`](components/AgentToolCalls.tsx), model in
[`lib/tool-activity.ts`](lib/tool-activity.ts)): status (the run-state glyph with its
name), the tool's name (`MCP` tag for MCP tools), its short arguments (the file, the
command, the pattern, `action ref`), and the duration (live while it runs, from the
`agent_tool_result` timestamp once done). A finished call shows its result's first line
(`⎿ …`), like a terminal. The row toggles the whole input (pretty JSON) and output. File
edits (Edit, MultiEdit, Write, `apply_patch`, Codex file changes) show an inline unified
diff with word marks inside rewritten lines, folded past `DIFF_COLLAPSED_LINES` (12)
lines; the whole input comes from `agent_tool.detail` (the server's bounded, parseable
JSON; the preview alone is cut at 200–1000 characters). Past `LIVE_VISIBLE_CALLS` (8)
calls the older ones fold into "N earlier tool calls". The activity chip and the run log
modal are unchanged.

When the turn settles (`agent_done`), its calls are anchored to the reply in the live
store (`anchorTools`, at most `MAX_SETTLED_TURNS` replies) and the reply shows one quiet
line above it ("Used 7 tools · edited 2 files +12 −3 · 34s") that opens the rows. A
steered segment keeps the calls that led to it. Anchors are this session's: a reloaded
mission shows its replies without them (tool calls are not persisted per message).
Sub-agent activity renders its tool events through the same rows (started and completed
events paired by tool-use id).

## Keyboard, slash commands and mentions

The composer answers like a terminal agent's prompt; the chords live in
[`lib/composer-keys.ts`](lib/composer-keys.ts) and the cheatsheet lists them
(Missions):

- **Enter** sends, **⇧↵** adds a line, **⌘↵ / Ctrl+Enter** sends even with a menu open.
- **Esc** interrupts the running turn with a short Undo toast (`INTERRUPT_GRACE_MS`,
  1.5 s); a second Esc stops it at once. The stop is the Stop button's (`abort`) of the
  mission Esc was pressed in. Esc first closes the palette, the queue edit or a command
  panel.
- **↑** with the caret at the start edits the last queued message (unchanged).
- **⌘K / Ctrl+K** anywhere in the focused Mission-mode pane focuses its composer
  (`focusShortcut`, the inline dock only); pressed in the composer, a dialog, a terminal or
  a code editor it keeps its meaning, so ⌘K twice opens the command palette.

Slash commands ([`lib/slash-commands.ts`](lib/slash-commands.ts)) run an existing
capability instead of becoming a message; each has an MCP v2 twin. Typing `/` at the
start of the draft lists them first in the `/` palette (name prefix, then contains);
`/model ` and `/effort ` complete the mission's models and levels in the palette.

| Command | Does | MCP v2 |
| --- | --- | --- |
| `/model [name]` | switches the model (no name: opens the runtime picker) | `specrails_missions(update, model)` |
| `/effort [level]` | sets the effort (no level: opens the picker) | `specrails_missions(update, effort)` |
| `/plan` | opens the Plan pill (else "no plan yet") | `specrails_missions(get, fields:["plan"])` |
| `/compact`, `/fresh` | "Start fresh with a summary" (`POST …/session/renew`) | `specrails_missions(renew)` |
| `/interrupt [message]` | stops the turn now; with a message: Intent interrupt delivery, else stop then send | `specrails_missions(abort)` / `send deliveryMode:"interrupt"` |
| `/steer message`, `/queue message` | the delivery of a busy send | `specrails_missions(send, deliveryMode)` |
| `/cost` | prints the cost panel above the composer | `specrails_missions(cost)` |
| `/help` | prints commands, keys and mention syntax | `specrails_system(help)` |

`/help` and `/cost` print into [`ComposerCommandPanel`](components/ComposerCommandPanel.tsx)
(never a message, Esc or × closes it). Anything else starting with `/` (a provider's own
command, the `/` actions' text, a path) is sent exactly as typed, and so is a known name
with an argument it does not take (`/plan now`).

`@` mentions keep inserting the existing `contextRefs` chips. `@spec:`, `@run:` (jobs and
traces) and `@file:` narrow the palette to one kind (Spanish also reads `@ejecución:` and
`@archivo:`, the words its glossary uses); local items match letters in order
after the direct matches ([`lib/fuzzy-match.ts`](lib/fuzzy-match.ts); IDs and `#` traces
stay exact). `@file` asks the mission's own search (`GET /api/agent/conversations/:id/files`,
fuzzy, the Intent worktrees while one is active, else the project's repositories) and
falls back to the code explorer's project discovery for a new mission or an older server.

## Usage by agent

The composer's usage pill ([`AgentUsagePill`](components/AgentUsagePill.tsx))
replaces the old context ring: Specrails works through sub-agents, so the main
agent's window alone said little about what a mission spent. The pill shows the
tokens the agents processed (fresh input + cache writes + output), or the cost
when a provider bills per token, with a bar of who processed them; it turns
amber / red when the conversation of the agent at work passes 75% / 90% of its window. Its panel lists the
main agent, each Intent's agent, every running sub-agent with its own memory
bar, the top others ("Show all" reads every one), what the provider never
itemized (Claude does not report each sub-agent's output) and what the view
could not cover. Two lines say what each figure measures, because they are
different things: the list is new work over the whole mission (cache re-reads
not counted), the foot is the size of the conversation now. That size belongs
to the agent at work (an Intent's while one runs, `mainContextAgent`), so the
foot names it and every other agent keeps its own in its row. Data: the server's `missionUsage`
([`lib/mission-usage.ts`](lib/mission-usage.ts)), pushed as `agent_usage` and
read once when a mission opens before any push. The Intent strip's cost
details show the same list ([`AgentUsageList`](components/AgentUsagePill.tsx)).

## Start fresh with a summary

The usage pill offers **Start fresh with a summary**
([`AgentSessionRenewAction`](components/AgentSessionRenewAction.tsx)) at the
foot of its panel, under the main agent's memory, as the primary button from
75%. A snapshot without a reported window (or right after a compaction) says
what is unknown and still offers the action. It asks for confirmation inline,
shows a running state, explains known refusals (`MISSION_BUSY`,
`MISSION_IN_INTENT`, …) in the person's language and shows provider errors as
sent, with Try again. It is disabled while a turn runs and while an extension
mode (Intent) owns the session. The pill holds that state, so closing the
popover mid-renewal keeps it. The server's `session-summary` row arrives as
`agent_system_row` (never an unread mark) and renders as
[`AgentSessionSummaryCard`](components/AgentSessionSummaryCard.tsx): a
collapsed "Session renewed · summary" event line that expands to the summary
the new session knows. The main agent's memory reads unknown until the new
session reports its context.
