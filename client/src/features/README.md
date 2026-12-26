# Frontend capability ownership

Application boot/composition stays in `App.tsx` and `main.tsx`. Each feature owns
its components, state, hooks, API clients, feature utilities and adjacent tests.
Generic UI primitives and shared infrastructure (origin/auth, WebSocket transport,
project caching, routing and native shell helpers) stay outside feature folders.

The [boundary manifest](boundaries.json) records each feature's public subpaths
and direct feature dependencies. Public subpaths avoid an eager barrel importing
React views when a consumer only needs a model or API client. New cross-feature
imports require an explicit manifest update; tests reject undeclared changes and
imports from feature code back into application composition.

The feature READMEs link every externally consumed entry point and collaborating
feature. This is ownership and dependency visibility, not a claim that all existing
UI collaborations are acyclic. Domain/validation code should depend on contracts;
HTTP, storage and native-shell effects belong in hooks or adapters.

Features: [analytics](analytics/README.md), [background](background/README.md),
[browser](browser/README.md), [cloud-profiles](cloud-profiles/README.md), [code](code/README.md), [continuity](continuity/README.md),
[dashboard](dashboard/README.md), [diagnostics](diagnostics/README.md), [docs](docs/README.md),
[inbox](inbox/README.md), [integrations](integrations/README.md), [missions](missions/README.md),
[onboarding](onboarding/README.md), [plugins](plugins/README.md), [projects](projects/README.md),
[provider-quota](provider-quota/README.md), [providers](providers/README.md), [rails](rails/README.md),
[settings](settings/README.md), [specs](specs/README.md), [subscription-usage](subscription-usage/README.md),
[terminals](terminals/README.md), [user-environment](user-environment/README.md).

Generate reviewed changes with `node scripts/audit-client-features.mjs --write`;
validate with `--check`. `--write` rewrites only the block between the
`audit-client-features:begin` / `:end` markers of each feature README (public
subpaths and feature dependencies, [scripts/client-feature-readme.mjs](../../../scripts/client-feature-readme.mjs));
hand-written sections outside it are kept. `--check` also fails when a block is
stale. Run client coverage after changes spanning capabilities.

## API calls: `requestJson`

New JSON calls go through `requestJson<T>(url, init?)` from
[`lib/api-response.ts`](../lib/api-response.ts) instead of `fetch` plus a hand-written
`if (!res.ok)` check. It returns the parsed body (`null` for an empty one) and throws an
`ApiResponseError` with `status`, `code` (the body's `code`, else `httpError`;
`htmlResponse` / `invalidResponse` for an unreadable answer) and the body's `error`/`message`
as its message (else a localized "HTTP <status>" line); `body` keeps the parsed error body
and `fromHttpStatus` tells a server refusal from an unreadable answer. Pass `signal` to cancel
(rejects with the usual `AbortError`) and `timeoutMs` to give up (`code: 'timeout'`).
`readApiJson(res)` is the same decoding for a `Response` you already hold. The URL rules do not
change: project calls still start from `getApiBase()`. Adopted so far in the background,
diagnostics and spec-record API clients, mission cost/usage and `missions/lib/agent-api.ts`;
migrate other call sites when you touch them. Test fixtures must return a real `Response`
(`new Response(JSON.stringify(body), { status })`), not `{ ok, json }`.

## Lazy surfaces and shared clocks

Anything not in the first paint loads on demand: routes and dialogs through `React.lazy` with
the existing fallbacks, dialogs mounted on first open with `hooks/useMountOnOpen`, xterm through
`terminals/lib/xterm-runtime.ts` (loaded with the first terminal session), the QR libraries with
the pairing dialog and the resource charts with their popover. Do not add a static import from the
shell (`App.tsx`, contexts, sidebars) to a heavy view; move a pure helper out of a component so its
consumer does not pull the component's dependencies.

Live elapsed labels read `hooks/useNow(intervalMs, active)`: one shared timer per interval size
instead of a `setInterval` per component. The app keeps one WebSocket per window
(`SharedWebSocketProvider`); register a handler and filter the frames you need, never open a
second socket to the same URL. Its reconnect backoff is jittered (`lib/reconnect-backoff.ts`).

## Accessibility and personalisation

App-wide preferences live in `lib/a11y-prefs.ts` (per machine, `localStorage`,
mirrored onto `<html data-density="comfortable|compact">` and
`data-motion="reduce|full"`; absent = follow the OS). Settings ▸ Appearance owns the
two controls (`settings/components/AccessibilitySection.tsx`, anchors `density` and
`reduceMotion`).

- **Density** is CSS only: `globals.css` defines `--density-*` variables per
  `data-density`, read by board cards (`SpecCard`, `TicketPostitCard`, `ChainCard`) and the
  rail list (`SpecRailsList`) through `py-(--density-...)` utilities. Do not fork a component per density. The specs board
  tier (rows vs post-its) takes the app density as its default
  (`specs/lib/specs-view-tier.ts`); a project's own choice or an applied saved view
  stores a tier and wins.
- **Reduce motion**: use `hooks/useReducedMotion` (override combined with the OS),
  never `motion/react`'s `useReducedMotion` (OS only) or `matchMedia` directly; outside
  React use `prefersReducedMotion()` from `lib/a11y-prefs`. CSS animations and
  transitions collapse under `data-motion="reduce"`; hand-written `prefers-reduced-motion`
  blocks in `globals.css` also honour `data-motion="full"`.
- **Live announcements**: one `<LiveAnnouncer/>` polite region (mounted in `App.tsx`)
  speaks `announce()` (`lib/announce.ts`: dedupe 4 s, throttle 1 s, at most 3 per
  flush); a project switch drops what was queued. Sonner toasts already live in their own polite region:
  do not announce them again.
- **Keyboard moves**: `m` on a focused spec card opens `specs/components/SpecMovePicker`
  (status targets) running the bulk handlers (`SpecBulkHandlers`), so Jira moves and undo
  match drag and drop. It acts on the whole selection when
  the card belongs to it. The palette action `spec.moveFocused` opens the same picker.
- **Focus and hints**: the global base ring in `globals.css` covers every button, link,
  `role=button|tab|switch` and `[tabindex]`. An element that sets `outline-none` must
  bring its own `focus-visible:*` style. Evidence that only lived in a `title` on a
  non-focusable span also gets an `sr-only` copy. `lib/__tests__/a11y-guard.test.ts`
  enforces both.

## Modals

Every modal follows the [modal standard](../../../docs/internals/modal-standard.md):
`DialogContent` from `components/ui/dialog.tsx` with one of five sizes
(`confirm`, `form`, `wide`, `workspace`, `fullscreen`), a sticky `DialogHeader`
(it owns the close button), `DialogBody` as the only scroll region and a sticky
`DialogFooter` with Cancel (ghost) before the primary action. Confirms use
`ConfirmDialog`. Stacking uses the named layers in `lib/layers.ts` (`base` 50,
`entity` 65, `stacked` 70, `capture` 80, `media` 100), never a literal
`z-[NN]`. Only `workspace` modals are resizable. Text inside a modal is at
least 12px (11px only on `data-chip` pills). Anything a user consults while
working (Docs, Analytics, activity log) is a candidate for a side sheet rather
than a modal. `components/ui/__tests__/modal-standard-guard.test.ts` rejects
hand-rolled `aria-modal` dialogs outside `components/ui` and sub-12px text in
modal files.

## Places (Back / Forward / links)

A *place* is where the person is, written to the URL so router history is the
navigation history and every place is a link. Do not invent a second history.

| Place | URL | Owner |
| --- | --- | --- |
| Spec detail modal | `?spec=<ticketId>` | `DashboardPage` (renders it and claims the host through `dashboard/hooks/useSpecDetailPlace.ts`) / `TicketDetailModalProvider` |
| Selected mission (Mission mode) | `?mission=<conversationId>` | `missions/hooks/useMissionPlaceSync.ts` |
| Plugins / Docs / Analytics modal | `?overlay=plugins\|docs\|analytics` | `App.tsx` (Board mode shows Plugins as the `/plugins` route) |
| Project switch | `?p=<projectId>` on the pushed entry | `useProjectRouteMemory` in `App.tsx` |
| "Needs you" inbox | `?inbox=1` | [`features/inbox`](inbox/README.md) (`InboxProvider`; opening a row replaces this entry with the place it leads to) |

Rules:

- Open a place with `usePlaceParam(name).open(value)` (pushes) and close it with
  `.close()` (pops the entry it pushed, otherwise removes the param in place).
  Never `navigate()` a place param by hand.
- **Not places** (use `replace`, or no navigation): filters, sort, search, tabs inside
  a modal, sidebar pins, run-strip focus (`⌥[ ⌥]`), terminal toggle, scroll, composer
  state and the Board/Mission toggle. Writing them with `setSearchParams` must pass
  `{ replace: true }`. A copied saved-view link (`?view=<id>`, `VIEW_PARAM`) is one of these: the
  specs board applies the view and drops the param in place, and `placeKey` ignores it.
- Back/Forward (`usePlaceHistory`) never flips `uiMode`: `placeKey(entry, mode)` decides
  what is the same place in the current mode, and entries that mean nothing there are
  skipped. Restoring re-runs no side effect (no launch, no new-mission draft).
- A surface that discovers its target is gone calls `usePlaceHistory().reportMissing(kind)`;
  after Back/Forward the entry is skipped with a quiet toast, otherwise the param is dropped.
- Shortcuts live in `hooks/useKeyboardShortcuts.ts` (`⌘[` `⌘]`; `Ctrl+[` `Ctrl+]` / `Alt+←` `Alt+→`
  off macOS), mouse buttons 4/5 in `PlaceHistoryProvider`, the title-bar buttons in
  `components/PlaceNavButtons.tsx`.

## First run: the sample project

The Welcome screen offers *Try it on a sample project* next to *Add your project*
([`features/onboarding`](onboarding/README.md)). It creates a bundled tic-tac-toe repo with three
specs under `~/Specrails Samples`, registers it, lands on the Board and shows a 3-step guide (spec,
rail, review) with a **Build the first Spec** action (the agent builds it alone through
`POST /api/projects/:id/tickets/:ticketId/build/start`) and **Watch a recorded run** as the honest
fallback. Costs are always labelled estimates. The platform tour is under **Help**: *Replay tour* in
the Docs dialog and Settings (`replayTour()` in `lib/onboarding-events.ts`; the shell listens in
`App.tsx`).

## Contextual help (Learn more)

`components/HelpHint.tsx` is the one way to link a screen to the guide: an `ⓘ` icon button
(`variant="icon"`, beside a heading or control) or a "Learn more →" link (`variant="link"`). It
asks the shell for the guide through `openDocs()` ([`lib/docs-events.ts`](../lib/docs-events.ts),
same window-event pattern as `openAppSettings`); `App.tsx` opens `?overlay=docs` (a place) and
`DocsDialog` selects the page and scrolls to the heading, over the current screen (`stacked`
layer, so it also opens over the floating chat). The accessible name always names the topic
("Learn more about daily budgets").

- **Topics** live in [`lib/help-topics.ts`](../lib/help-topics.ts): `topic → { category, slug, anchor }`.
  The anchor is an explicit `## Title {#anchor}` on a heading of `docs/guide/<locale>/<category>/<n>-<slug>.md`,
  identical in all 8 locales (never a translated slug). `lib/__tests__/help-topics.test.ts` fails on a dead
  anchor in any locale or a topic without `help.topics.<id>` (`common.json`).
- **Adding a hint:** add the topic (and its anchor in all 8 guides, plus the topic name in all 8
  `common.json`), then render `<HelpHint topic="…" />`. Do not hard-code guide URLs.
- **Where they are:** section links in app/project settings (`APP_SETTINGS_HELP`, `PROJECT_SETTINGS_HELP`),
  the daily budget card, the specs board, and empty states (`EmptyState learnMore="…"`: one sentence of
  what will appear, the primary action, then Learn more).
- **Cheatsheet search:** the `?` cheatsheet filters shortcuts and asks `GET /api/docs/search` (current
  locale titles/headings) for guide matches that open in the guide at the heading.

## Undo instead of confirm

Reversible actions (delete a spec or mission, move a spec to another status,
change its labels) apply immediately and call
`useUndo().pushUndo({ projectId, label, undo })` from [`hooks/useUndo.tsx`](../hooks/useUndo.tsx).
It shows an 8 s toast with **Undo** and registers **⌘Z / Ctrl+Z** (ignored in
text fields, code editors and terminals). The stack is per project: ⌘Z only
reaches entries of the active project and a project switch dismisses the
previous project's toasts, so `undo` must address its project explicitly. Without
a provider `pushUndo` is a no-op that returns `false`. Throw `UndoBlockedError`
from `undo` to refuse with a specific reason.

A bulk change (board multi-select) pushes ONE grouped entry whose `undo` reverses every spec it
changed; see [specs: multi-select](specs/README.md#multi-select-bulk-actions-and-saved-views).

Deletes are soft (specs and missions stay restorable for 30 days under project
settings → Recently deleted, `settings/components/RecentlyDeletedSection.tsx`).
Keep a confirm only for what cannot be reversed: discarding unpushed work,
force-closing a PR, removing a project, deleting permanently, and deleting a
mission whose agent turn is still running.

## Command palette as an action hub (⌘K)

[`components/CommandPalette.tsx`](../components/CommandPalette.tsx) searches missions, projects
and specs and runs **actions**. The registry is
[`components/command-palette/palette-actions.ts`](../components/command-palette/palette-actions.ts):
each action has an `id`, i18n label, `group`, icon, `shortcut` (shown through `keyboardLabel`),
`when(ctx)` availability, `run(ctx, arg)` and an optional `page(ctx)` for an argument.

- **Actions own no business logic.** They call what the buttons call. The surface that owns a
  handler registers it with `useRegisterPaletteSurface(key, surface)`
  ([`lib/palette-bridge.ts`](../lib/palette-bridge.ts)): the specs column (`specs`: New spec, move
  the focused card), the dashboard (`board`: status move with Undo or the Jira workflow move,
  `dashboard/hooks/useBoardPalette.ts`), the specs board's multi-selection and saved views
  (`selection`: Select all in column, bulk Move / Label / Priority / Delete while specs are
  selected, Save current view, Switch view). A surface that is not mounted is
  absent, so its actions are hidden. A surface is an object of functions; the registry stores a
  facade that forwards to the latest render, so lists are read fresh, never snapshotted.
- **Adding an action:** append to `PALETTE_ACTIONS`, add its label to `commands:palette.actions`
  in all 8 locales (the locale test fails otherwise), and give it a `when` that mirrors the
  button's own guard. Need a new handler from a feature? Add a surface key and register it there;
  never import a feature page into the palette.
- **Ranking.** The Actions group leads when the query starts with `>` or a verb (the locale's
  `palette.actions.verbs` list, or 3+ letters of one), otherwise it trails the existing groups.
  `>` alone shows only actions. Hard caps: `MAX_ACTION_ROWS` leading, `MAX_TRAILING_ACTION_ROWS`
  trailing. The mission/project/spec groups and their ranking are untouched.
- **Argument pages** (cmdk pages): a stack of `ArgPage`s inside the same dialog (never a nested
  dialog). Backspace on an empty query, or the back chevron, pops one. Options may `load()` async
  (status targets, Jira workflow statuses), may be `disabled` with a hint, and may lead to a
  further page (pick a spec, then a status). The spec an action defaults to is the one
  open in the detail modal (`?spec=`); the palette sits on the `stacked` layer so it opens over it.
- **Empty query:** *Recent actions* (last 5 ids, per viewer, `localStorage` in try/catch, only
  those still available) and *Recent places* (`usePlaceHistory().recent()`: last distinct places of
  the active project; selecting one *pushes* it). The palette itself is never a place.
- **Scoped search (CD6).** A leading prefix narrows ⌘K to one source: `#` specs, `@` missions, `/` settings,
  `f:` files, `?` the guide ([`search-scopes.ts`](../components/command-palette/search-scopes.ts)).
  The prefix becomes a chip in the input (the input then holds only the query); Backspace on an empty input, or the
  chip's ×, removes it; an empty unscoped input lists the prefixes as buttons. `>` actions and the unscoped groups are
  unchanged, except that a strong settings match (3+ characters) adds a small *Settings* group (cap
  `UNSCOPED_SETTINGS_CAP`). Per-scope row caps live in `SCOPE_ROW_CAPS`.
  - **Sources.** `#` → `GET /search/specs` ([API](../../../docs/internals/api-reference.md)),
    `f:` → the code explorer's `GET /code/find` (selecting opens `/code?path=`), `?` → `GET /api/docs/search` (selecting
    calls `openDocs` at the heading), `@` → the existing mission search. The remote scopes share one debounced, abortable
    hook ([`useScopedSearch.ts`](../components/command-palette/useScopedSearch.ts)); an answer is only used for the
    scope/project/query it was asked for. `#` and `f:` need an open project.
  - **Highlights are ranges, never HTML.** Servers send `{ text, ranges }`; client-side matches (titles, paths,
    settings) are computed by `rangesForQuery`. [`SnippetText`](../components/command-palette/SnippetText.tsx) renders text
    nodes and `<mark>` after `sanitizeRanges` (integers, in bounds, sorted, merged), so markup in a spec title shows
    literally.
  - **Settings registry** ([`settings/lib/settings-registry.ts`](settings/lib/settings-registry.ts)): one typed entry per
    settings block (`id`, `scope` app\|project, `section`). Copy lives in `commands:palette.settings.entries.<id>.label|keywords`
    (all 8 locales, keywords per locale). Each block carries `data-setting-id="<id>"` (`SettingAnchor`, or `data-setting-id` on
    `SettingsCard`). Selecting a row calls `openAppSettings(section, id)` / `openProjectSettings(section, id)`;
    the dialog then runs `focusSettingAnchor` (waits for the pane to be visible, scrolls,
    focuses the first control, outlines the block for ~2 s). `settings/lib/__tests__/settings-registry.test.tsx` mounts both surfaces and
    fails on a registry id without an anchor (or an anchor without an entry). **Adding a setting block:** add the anchor, the
    registry entry and its label/keywords in the 8 locales.
- **Settings sections** are deep links: `openAppSettings(section)` and
  `openProjectSettings(section)` ([`lib/app-settings-events.ts`](../lib/app-settings-events.ts));
  both use native surfaces on desktop and in-app modals in web. The project dialog keeps a sticky section index
  (a select below 900px) with scroll-spy. Legacy `/settings` links still open the corresponding section or block.
