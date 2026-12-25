# inbox

The "needs you" inbox: one panel, across every project, of what waits for the person (a stopped
Spec, an amendment, a delivery, an Intent to agree to, a waiting chain, what a computer that left the account was building,
a reached limit, a failed Jira write, a mission waiting for its network, an agent that the Specs built alone need and that only
the person can put right), plus its notifications, unseen state and Dock badge. The model is
[`lib/inbox-model.ts`](lib/inbox-model.ts), the wording [`lib/inbox-item-text.ts`](lib/inbox-item-text.ts),
the shared state [`context/InboxContext.tsx`](context/InboxContext.tsx).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/InboxButton.tsx](components/InboxButton.tsx)
- [components/InboxDialog.tsx](components/InboxDialog.tsx)
- [context/InboxContext.tsx](context/InboxContext.tsx)
- [lib/inbox-api.ts](lib/inbox-api.ts)
- [lib/inbox-model.ts](lib/inbox-model.ts)

## Feature dependencies

- [cloud-profiles](../cloud-profiles/README.md)
- [integrations](../integrations/README.md)
- [providers](../providers/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## "Needs you" inbox

A title-bar button (count badge), `⌘⇧I` on macOS / `Ctrl+Alt+I` on Windows and Linux, the ⌘K action *Open inbox* and the place
`?inbox=1` open one panel that lists what waits for the person across **every
project**, grouped by project, newest first.

- **Projection, not a store.** Items come from `GET /api/inbox`
  ([server module](../../../../server/modules/inbox/README.md)), which reads each registered
  project's own state. The client keeps no cross-project cache: the list is refetched
  on open, on app focus, every 60 s while visible, at once when a computer leaves the account
  (`useComputersLeft` of [cloud-profiles](../cloud-profiles/README.md)) and (debounced) on the WS events that
  change attention (`spec_record_updated`, `spec_chain_updated`, `jira.outbox_changed`,
  `spending.invalidated`, `agent_network_wait`, any project).
- **Sources** (`server/modules/inbox/domain.ts`): a Spec that `stopped` (a rule or the person stopped it), an
  `amendment` the agent asked for, a `delivery` that waits for the person's word (or that review findings still block),
  an `intent` (or a plan of several) nobody is with that is ready to agree to, or that asks them something: its row opens its card, and
  never agrees to it from the list, where nobody has read it, a `chain` that waits (on a stopped Spec, or held by Specrails), a Spec or a chain `abandoned` by the computer that
  was building it (it is not in the account any more; it is continued where the item leads), a spend `limit` that is reached (daily, weekly or
  monthly), a `jira` write that exhausted its retries, a `mission` that stopped waiting for its provider's network, and an `engine`
  (or git, to deliver) that the Specs built alone wait for: one item for all of them, whose title is its name.
  The server says which (`engine.of`), and [`lib/inbox-api.ts`](lib/inbox-api.ts) puts the name.
- **Primary action**: *Open Spec* (`open-spec`) opens the Spec panel (`?spec=<id>`, over the Spec's mission in Mission
  mode, over the board in Board mode) after switching project when needed; *Open chain* (`open-chain`) and *Open mission*
  (`open-mission`) close the inbox and ask the missions feature to show the mission that holds the chain's plan or the
  card, through `requestOpenMission` (`lib/mission-events.ts`, answered by `MissionOpenRequests`); a chain no mission
  holds opens the Spec it waits on. *Raise limit* (`raise-limit`) opens the limits panel; *Retry* (`retry-jira`) calls
  the Jira outbox retry of the item's project, and that of an engine (`retry-engine`) tries everything that waits for it, as
  the one of a rail does ([specs](../specs/README.md#the-spec-panel)): its row says that it is being tried, and goes by itself.
- **One wording per item.** `lib/inbox-item-text.ts` (`inboxItemText`, pure; `useInboxItemText` binds it in React) is
  the only place an item's title, kind words and detail are chosen: the inbox row and its notification
  (`inboxAttentionText`) both read it. A reached limit is named by the limit (*Project daily limit reached* ·
  *Work paused* · *$5.12 of $5.00 spent*), never by the server's raw title; an engine that asks to sign in says how
  (*Run claude auth login in a terminal on this computer…*), never what its provider answered; any other item says why in the server's
  one plain line (a chain without one says how far it got). The command palette lists no inbox item (one
  *N things need you* row opens the inbox).
- **Row actions.** One primary button per row; everything else is in its **More actions** menu (`⋯`,
  `components/ui/dropdown-menu`): Snooze 1 hour, Snooze until tomorrow, Done, Mark as read / unread, Mute notifications
  from the project. The group header holds only the project name and its bell (tooltip *Mute notifications from …*).
- **Snooze (1 hour, until tomorrow 08:00) and Done** are per viewer (`localStorage`, in try/catch)
  and keyed by item id **and state version**: when the underlying state changes the item
  comes back. Entries older than 30 days are pruned.
- **Place:** `?inbox=1` is pushed on open (Back closes it). Opening a row replaces that
  entry with the place it leads to.
- **Notifications (attention):** every new item version (`id` + `version`, recorded in
  `localStorage` `specrails-desktop:inbox:announced`, pruned after 30 days) is announced once through the
  app's attention pipeline ([`lib/attention`](../../lib/attention/attention-center.ts), `hooks/useInboxAttention.ts`):
  an OS notification when the app is in the background, a toast with **Open** when it is focused elsewhere,
  nothing when the inbox, the item's Spec panel (`?spec=`) or its mission is on screen.
  The first snapshot after startup is recorded silently, so a restart never announces old news (what arrived
  while the app was closed shows through the unseen dot and the Dock badge instead). Snoozed / done items
  are recorded, not announced. Title: the kind (*Spec stopped*, *Ready: waits for your word*…); body: project ·
  item · plain cause. Categories: `question` (amendment, an Intent that asks something, mission card), `review` (delivery, an Intent that is ready), `failed` (stopped,
  chain, abandoned, Jira, engine: once for each time it is needed, whichever Spec asks), `budget` (limit reached). A provider-limit alert opens the inbox (`lib/inbox-events.ts`).
- **Back from away.** A native notification in the desktop app cannot be clicked through, so when the main
  window regains focus one toast sums up what was announced meanwhile (*3 things need you*): **Open** for a
  single item (the row's primary open handler; a Retry item opens the inbox instead), **Open inbox**
  otherwise (`hooks/useAttentionReturn.ts`). Browser notifications also open the item on click.
- **Unseen.** An item version is *seen* once it is displayed in the open inbox or opened (per viewer,
  `localStorage` `specrails-desktop:inbox:seen`, pruned after 30 days, renewed while the item stays). Rows show a
  dot while unseen, and for the rest of the open session after being displayed; **Mark as unread** / **Mark as
  read** toggle it (an item marked unread is not re-marked while the inbox stays open).
- **Dock badge** (desktop app, macOS Dock and Linux launcher; Windows has no count badge) = unseen items outside
  muted projects, sent to the guarded host command `desktop_set_badge` only when the number changes; cleared at 0
  or when Settings ▸ Notifications ▸ Dock badge is off.
- **Mute a project.** The bell in a project's group header (or *Mute notifications from …* in a row's menu) mutes /
  unmutes its notifications (Settings ▸ Notifications lists every project too); its items stay listed.
- **Shortcut.** `Ctrl+Shift+I` opens DevTools in WebView2 and Chromium (development builds and the
  web view), so off macOS the chord is `Ctrl+Alt+I` (`useKeyboardShortcuts`, `SHORTCUTS` with `platform`,
  `keyboardLabel`). macOS keeps `⌘⇧I`. The count badge is neutral (it mixes stops, answers owed and deliveries).
- **Opening an item of another project** closes the inbox, switches project and navigates one frame later
  (the route memory restores the project's last page in the same commit and would overwrite it).
- **Done / Snooze** show a toast with Undo (sonner directly: the app undo stack is per project) and move the
  focus to the next row. The dialog opens with the first row's primary button focused; only the focused
  primary is filled, the rest are outlined.
- Panel keyboard: `↑ ↓ Home End` walk the rows' primary buttons, `Tab` reaches a row's `⋯`, whose menu takes the
  arrows while open; `Esc` closes the menu only (it is portalled into the dialog, so the dialog's focus trap lets its
  items take focus), then the panel.
- **The count is the app's number.** `count` (items not snoozed or done) is the title-bar badge and the palette's
  *N things need you* row.

Run the adjacent tests with `npm run test --prefix client -- src/features/inbox`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.
