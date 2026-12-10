# Creating specs

A **spec** in specrails-desktop is a description of work you want done — what the AI agents will read and act on. This guide walks through every way you can create, refine, compare, and organise them.

## Creating a spec

Open the Dashboard and click **New spec** (the Plus button on the SpecsBoard toolbar). The **Add spec** dialog opens with three modes:

- **Quick** — you describe what you want; the AI writes the full spec.
- **Explore** — you converse with the AI and shape the spec turn by turn.
- **Raw** — your prompt is saved verbatim as a spec, with **no AI** involved.

### Quick mode

For when you already know what you want. Type your idea; the AI generates the full spec. This is usually a single turn — but it runs multi-turn when you give it the full codebase (the context slider's higher presets) or attach files, so it can read what it needs first.

**Controls:**

- **Engine + model** — the engine selector (multi-provider only) and a model picker. The model defaults to a sensible choice for the engine and can be overridden per spec.
- **Context slider** — Quick mode shows the same context preset slider as Explore, capped at the **Max** preset (see the table below).
- **Fine-tune** — expand to toggle the underlying flags by hand, including **Enrich with Contract Layer**.
- **From a website** — when the browser-capture feature is enabled, this opens an embedded browser so you can capture a page (DOM, screenshots, network) and turn it into a spec.
- **Attachments** — drop mockups, briefs, or data files into the idea field. Attachments give the AI more to work with (and switch Quick generation to multi-turn).

**Enrich with Contract Layer** appends a structured block to the generated description so downstream agents don't have to guess names or shapes:

- **Naming Contract** — exact identifiers to reuse
- **Data Shapes** — JSON-ish payloads
- **State Machine** — transitions
- **Invariants** — must-hold properties
- **File Touch List** — files the implementation will edit

Your last choice for this toggle is remembered per project.

While the spec is being generated, a toast in the corner shows the project name, a truncated copy of your idea, and the **elapsed time** ("Generating… 0:12"). When it finishes it switches to "Generated in <time>" with a **View** action that jumps straight to the new spec.

### Explore mode

For when the spec needs shaping. You converse with the AI; a live draft updates each turn.

**Context preset slider** — pick how much the AI sees before it answers. Each preset flips a set of concrete flags:

| Preset | What the AI sees |
|--------|------------------|
| Minimal | Just your message — nothing else loaded. Fastest and cheapest. |
| Light | + your specrails tickets (`.specrails/local-tickets.json`). |
| Standard | + specrails tickets **and** OpenSpec specs. |
| Rich | + full-codebase read access (Read / Grep / Glob). |
| Max | Rich, plus a **Contract Layer** enrichment pass. |
| Desktop | Max, plus **project MCPs** (`.mcp.json`) **and your own approved MCP servers**. |

Rich and Max both load the full codebase — they differ only in whether the Contract Layer pass runs. The decision is per-conversation (saved on `chat_conversations.context_scope`) so it doesn't bleed into other Explore sessions.

The **Desktop** preset is Explore-only — Quick mode caps the slider at **Max** (no project/approved MCPs), as noted under [Quick mode](#quick-mode) above.

Click **Fine-tune** to set the flags individually. One toggle only appears here:

**Buttons in the shell:**

- **Save as draft** — persists the conversation as a draft ticket so you can come back later. Available once you've sent at least one user message. The draft carries `origin_conversation_id` pointing back at this conversation so you can resume it from the dashboard.
- **Review →** — opens a Review overlay that diffs the proposed spec against the baseline before you commit.
- **Create spec** — promotes the live draft to a real spec (status `todo`). When you're editing an existing spec the same button reads **Update spec** instead. The conversation stays in history.
- **Minimize** — parks the conversation as a chip in the minimized-chats dock; click the chip later to restore it.
- **Discard** — destructive, asks for confirmation.

### Raw mode

No AI. Whatever you type is saved verbatim as a spec, with a title (auto-derived from the first line, editable), a priority, and optional labels. Use it when you already have the spec text and just want it on the board.

## Drafts

A draft is an in-progress Explore conversation saved as a ticket with status `draft`. Drafts behave like normal tickets but:

- Carry a `Draft` pill where the priority pill would be.
- Live in the active (Todo) bucket with a subtly tinted border — there's no separate Backlog column.
- Have a **Continue editing** action in the detail modal that re-opens the original conversation with its full chat history.

Drafts are never auto-deleted. You either discard them explicitly or commit them to a real status.

> Pro tip: when you're not sure if a spec is worth doing, save it as a draft and let it sit. The next morning, open the draft, glance at the description, and decide.

## Compare two specs side by side

Open any spec modal. Then either:

- **Drag the modal header** toward the left or right edge of the screen — once you cross 20% of the viewport it snaps to a half-screen panel and a picker of your other todo specs appears on the opposite side.
- **Click "Compare"** in the modal toolbar — same result, no drag.

```
Drag left:                          Drag right:
┌────────┬─────────┐                ┌─────────┬────────┐
│ Spec A │ Picker  │                │ Picker  │ Spec A │
│        │ ┌─────┐ │                │ ┌─────┐ │        │
│        │ │ #2  │ │                │ │ #2  │ │        │
│        │ │ #5  │ │                │ │ #5  │ │        │
│        │ └─────┘ │                │ └─────┘ │        │
└────────┴─────────┘                └─────────┴────────┘
```

Click a picker card and that side becomes a second detail modal — now you have two specs open side by side, fully interactive.

**Resize the split** by dragging the vertical divider, or focus it and use arrow keys / Home / End / 0. The ratio is clamped between 25% and 75%.

**Exit rules:**

- Backdrop click → close both.
- `×` on the *original* (origin) side → close both.
- `×` on the *other* side → return that side to the picker.
- Open a third spec from a link inside either panel (e.g. an epic chip in the SMASH sidebar, or **Continue editing** on a draft) → split-view collapses and the third spec opens centred.

**URL persistence:** the comparison is encoded in the URL as `?compare=<id>&compareSide=<side>&compareOrigin=<id>`, so a page refresh restores the split.

**Viewport:** disabled below 900px. If you shrink the window while in split, the app collapses cleanly to a centred modal.

## SMASH a big spec

Got an epic that's clearly too big? Open it and click **SMASH Spec into Sub-Specs** in the toolbar. The AI decomposes it into a family of sub-specs. Each child:

- Gets `parent_epic_id` pointing back at the epic.
- Carries an execution order (the SMASH agent decides the right order).
- Carries a short summary surfaced on its postit card. The agent is asked to keep it to ~120 characters; the server hard-caps it at 240 characters as a safety net.

Inside the epic's modal you'll see an **Epic Family Sidebar** listing all children. Inside each child's modal, an **Epic Breadcrumb** lets you jump back to the parent. If the epic already has children, the button reads **Re-SMASH** and regenerates the family (after a confirmation).

## Continue Editing — refine an existing spec

For any spec with status `draft`, `todo`, or `backlog`, the detail modal shows a **Continue editing** button. Click it and:

1. The spec opens in a fresh Explore shell with the draft pane pre-seeded with the current title, description, priority, labels, and acceptance criteria.
2. If the spec was originally an Explore draft (i.e. it has `origin_conversation_id`), that original conversation is resumed — you see the chat history.
3. You type the first refinement. The AI updates the live draft.
4. The Review step shows a real diff against the current spec before you commit.
5. On commit, the spec is PATCH-ed — no new ticket is created.

Continue Editing works from the dashboard or from inside a split-view comparison — triggering it from a split-view panel collapses the comparison automatically because the shell needs the full screen.

The Contract Layer (if a spec has one) is shown inside the detail modal as a collapsible disclosure with an `N/5 populated` badge. You can re-run the enrichment for a single ticket from there.

## Addenda — iterate on a spec without rewriting it

Once a spec has work behind it (a PR under review, a merged feature, a half-done
run), the way to ask for *more* is an **addendum**, not a description edit.
Rewriting the description drifts the spec away from what was originally asked,
syncs that drift to Jira on linked projects, and makes the next run re-plan the
whole feature.

The detail modal shows an **Addenda** section under the description:

- **Add addendum** — pick a kind (*Change request*, *Review feedback*,
  *Clarification*, *Constraint*), optionally a title, and write the note in your
  own words (markdown; paste reviewer comments verbatim). ⌘/Ctrl+Enter saves.
- Each addendum carries a lifecycle pill: **Open** (rides into the next launch),
  **In flight** (claimed by a running job — frozen until it settles),
  **Applied** (delivered by a completed run), **Dismissed** (withdrawn).
- Open and dismissed addenda can be edited; applied ones can be reopened so the
  next launch carries them again; nothing can be changed while in flight.

Then launch the spec as usual — Implement, SDD Quick, Freestyle, a custom loop,
or a revision from the review packet. Every AI step of the run is briefed with
the open addenda: a spec that already has delivered work is iterated (only what
the addenda ask changes), never re-implemented, and the run ends with an
`ADDENDA REPORT` the review packet shows as *Applied / Partially applied /
Blocked / Not reported* per addendum. If the run fails or you discard the
delivery, the addenda return to **Open** automatically.

The board shows an accent chip with the open-addenda count on the spec card, and
the mission agent can add addenda for you (`specrails_specs(addendum_add)`)
when you ask it to change something about an existing spec.

## Status visuals

Every spec card shows a status indicator that stays consistent across view modes:

| Status | Indicator | Border |
|--------|-----------|--------|
| `draft` | Accent-secondary dot, `Draft` pill | Subtle accent-secondary tint, dashed on postit |
| `todo` | Gray dot, muted text | Dashed left border |
| `in_progress` | Blue pulsing dot, bold text | Solid blue left border |
| `done` | Green checkmark, dimmed text | Solid green left border |
| `cancelled` | Red X, dimmed text | No border |

## Filtering and sorting

The SpecsBoard toolbar has two rows that line up with the Rails toolbar across the splitter.

**Row 1** (left to right):

- **Search** — narrows the board by title, `#number` (or a bare number), label or Jira key, as you type. Press `/` anywhere on the board to jump to it; `Esc` clears it, a second `Esc` leaves the field. Search is not saved: it resets when you switch projects.
- **Filters** — one button for every filter beyond status. A badge shows how many values are active. It opens a panel with a section per dimension, each with its own **Clear**:
  - **Labels** — multi-select across every label in the project (a "Find a label" box appears once there are more than eight).
  - **Epic**, **Sprint** and **Jira status** — shown only on **Jira-linked** projects that carry that data. Jira status lists the board's real workflow statuses (e.g. "Code Review") grouped under the state they map to.
- **Sort and view** — **Default**, **Ticket #**, **Priority** (plus **Jira key** on Jira-linked projects), the ascending/descending toggle, and the List / Post-it switch. On a narrow column they fold into one menu.
- **New spec** — the primary action (also `⌘↵`).

**Row 2** is the **status selector**: **Active** (default: draft, todo, in progress, on review), **All**, then one segment per status, each with a live count. On a narrow column the less-used statuses fold into **More**; the status you picked always stays visible.

**Row 3** appears only while a search or filter narrows the board: one removable chip per active value, "x of y" specs, and **Clear all**, which clears search and filters but keeps your status pick.

Filters and the status pick are remembered per project; status and Jira status are also mirrored to the URL.

Priority itself is set per spec from the right-click menu (below), not from a toolbar filter — there is no priority filter.

## Right-click context menu

Right-click any spec card (in any view mode):

- **Delete ticket** — applies at once and offers **Undo** (also **⌘Z** / **Ctrl+Z**) for about eight seconds. The spec moves to **Settings → Recently deleted** for 30 days, where it can be restored or deleted permanently.
- **Change status → Todo / Done**
- **Set priority → Critical / High / Medium / Low**

On a **Jira-backed** spec the first item changes from **Delete ticket** to **Move to `<status>`** (which transitions the linked Jira issue) with a separate **Discard** flow, since a Jira-backed spec can't simply be deleted locally.

## View modes

The SpecsBoard has **two** view modes, switched from a toolbar toggle and remembered per project:

- **List view** (`row`) — compact one-line rows.
- **Post-it view** (`postit`, the default) — postit-style cards with short summaries; drag a card onto a rail to queue it.

(The separate List / Grid / Post-it picker you may see elsewhere — like the split-view comparison picker — is its own surface and unrelated to this toggle.)

## What happens behind the scenes

You don't need this to use the feature, but it's nice to know:

- Specs live in a JSON store in the project's workspace, `~/.specrails/projects/<project>/workspace/.specrails/local-tickets.json` (older projects keep it in `<project>/.specrails/`).
- A file watcher catches external edits (e.g. when an agent flips a spec to `in_progress`) and broadcasts a WebSocket event, so the board updates instantly.
- Every AI CLI invocation that actually creates or refines a spec is recorded in your analytics under one of these surfaces:
  - `quick-spec` — Quick mode generation (and the Quick-mode Contract Refine pass).
  - `explore-spec` — every Explore conversation turn (and the Explore Contract Refine pass).
  - `ai-edit` — Continue Editing / AI Edit refine turns.
- Drafts are linked to their conversation via `origin_conversation_id`. Deleting a draft cascades to its conversation when no other ticket references it; deleting a conversation clears the field on any linked tickets.

## Where to go next

- [Running pipelines](running-pipelines.md) — drag those specs onto rails and launch the implementation pipeline.
- [Tracking cost](tracking-cost.md) — see what each spec is costing you.
- [Customising the app](customizing.md) — set a daily budget so you can stop worrying.
