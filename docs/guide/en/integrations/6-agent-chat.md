# Operate Specrails by chatting (Agent Chat)

The **Agent Chat** is a copilot that lives *inside* Specrails and can drive the whole app for you. Instead of clicking through projects, specs, rails and analytics, you just ask: *"how many jobs succeeded this week?"*, *"create a spec for social login in the API project"*, *"launch the three highest-priority specs and tell me when they finish"*. It carries out the work by calling Specrails' own tools — the same ones the [MCP server](mcp-server) exposes — while you watch the dashboard update live behind it.

> **Not to be confused with the pipeline agents.** The *Agents* section (Architect → Developer → Reviewer) is about *how a rail implements a spec*. The **Agent Chat** is a single assistant that *operates the app itself*. Different thing, same word.

## Opening it

There's a floating **bubble** at the bottom of the window — click it to open the panel, or press **⌘⇧A** (**Ctrl+Shift+A** on Windows/Linux) from anywhere. The panel is a real window you can move, resize, maximize, and drop back to the bubble; it remembers where you left it.

It's **non-modal on purpose**: the dashboard behind it stays live, so when the agent launches a rail or creates a spec you see it appear in real time — you're not looking at a frozen screen.

## Reuse selected text

Select text in a mission conversation to open its context menu.

**Ask about this** opens a side conversation about the selection, like a quick "by the way" question. Type a question, or press Enter on an empty box to have the text explained in this mission's context. The answer uses the mission's earlier conversation, and you can ask follow-ups. Nothing is saved: the mission, its composer and its agent session are not touched, and closing the window discards the side conversation. The footer names the model that answered.

**Add to mission**
sends it to that same mission, using its normal queue if it is busy, and keeps
your unfinished composer draft.

**Start a separate mission** offers **From scratch** (only the selection) and
**With context · Fork** (history and its attachments through the last message
covered by the selection, included). Both add a split pane, keep the existing
panes, and place the selected text in the new composer for editing. Press Enter
when you are ready; opening the mission sends nothing. The fork uses its own
agent session and copies of the files, and shows the original mission's title.
Inherited cards are read-only records; their actions are not repeated.

You can also right-click the selection or press **Shift+F10**. Use arrow keys to
move through the menu and **Escape** to close it. Select committed messages;
text still streaming or waiting in the queue is not available yet.

## Several missions side by side {#split-view}

Right-click a mission in the sidebar (or press **Shift+F10** on it) and choose **Split view**, **Open to the right** or **Open below**. Split view puts it next to the mission you are in when there is room for both, otherwise below it. To open a **new** mission beside the one you are in, use the arrow next to **New mission** (or right-click it, or hold it): **Open to the right**, **Open below** or, in the desktop app, **Open in a new window**. You can also drag the **New mission** button onto a mission: the half where it will open lights up as you move, and it opens there when you let go (Esc cancels). Missions in the sidebar drag the same way: drop one beside a mission to open it there, or onto another pane to move it (the mission in the main pane stays put). To rename a mission, choose **Rename** in that same menu or double-click its name in the sidebar: the name turns into a field with all of it selected; **Enter** saves, **Esc** keeps the old name, and an empty name goes back to the automatic title.

- **Resize** by dragging the line between two missions. It snaps to the middle; double-click it to share that space evenly. With the line focused, the arrow keys move it (Shift for bigger steps) and Home centres it.
- **Split and arrange panes** (the split-square button in each mission's header): open another mission to the right or below, move the mission left, right, up or down, swap it with another one, maximize it, equalize all missions, or close it. Options that would leave a mission too small (under about 360 × 240 px) are disabled.
- **Shortcuts:** **⌥⌘]** / **⌥⌘[** next or previous mission, **⌘⇧↵** maximize or restore, **⌥⌘=** equalize, **⌥⌘W** close the mission you are in (on Windows/Linux, Ctrl+Alt instead of ⌥⌘ and Ctrl+Shift+Enter).
- **Small windows:** when the missions no longer fit, they stack: a row of tabs at the top picks the one shown, and the others keep running. The open tab carries that mission's controls (split, close and the ⋮ menu) next to its name, and a double-click on a tab renames the mission; when the window widens again they go back to each mission's header.

The layout and its sizes are remembered in this window across restarts; missions that were archived or deleted are left out. Closing a mission's pane never stops or deletes it.

When the agent writes while you are away (the app in the background, or another mission open), a **New** line marks where it started; it stays there while you read and clears once you write in that mission.

## How full the context is {#context-ring}

A small ring next to the message box shows how much of the mission's context window the provider session has used, as the provider reports it. Click it for the tokens used, the window size and the model. When the provider does not report the window, or has just compacted the context, the ring stays empty and says what is unknown. Providers compact the context on their own when it fills up.

**Start fresh with a summary.** From the ring's popover (the main button once the context is 75 % full), Specrails writes a summary of the mission: goal, decisions, current state and next steps. Your next message then starts a new provider session that knows only that summary. The conversation stays in the history, and a collapsed **Session renewed · summary** line shows what the new session knows. It asks you to confirm first, and it is not available while a turn is running or while the mission is in Intent, which runs in its own session.

## Prerequisite: the MCP server

The Agent Chat drives the app through the embedded **Specrails MCP server**, so that has to be on. If it isn't, the panel opens with a one-click **Enable Specrails MCP** banner — press it and you're ready (no restart). See [Control Specrails from any AI](mcp-server) for the details; nothing is installed, it's all local to your machine.

## Choosing what it works on

The header has a **project selector**. Pick a project and everything you ask is scoped to it — *"launch the high-priority ones"* resolves against that project. Leave it on **Home** and the agent works across your whole setup: it can list or create projects and answer questions that span everything. If you ask something project-specific while on Home, it will ask you which project (or offer to create one) rather than guess.

Picking a project here **does not** move your dashboard — the agent's target and what you're looking at are independent.

## Permission levels — you hold the leash

The agent can touch the whole app, so you decide how much freedom it has with a **level** you change live by pressing **Shift+Tab** (the same cycle Claude Code uses). Each level includes everything below it:

| Level | What it can do |
|---|---|
| 👀 **Observe** | Read only — list and inspect projects, specs, jobs, analytics. Nothing changes. |
| ✍️ **Edit** | The above **+** create and edit (specs, settings, rail config) — reversible changes. |
| ⚡ **Operate** | The above **+** launch AI work that **costs money** (rails, spec generation). |
| 🔥 **Autonomous** | The above **+** delete and stop things — irreversible actions. |

Start on **Observe** and raise the level only when you want the agent to act. If it tries something above the current level it stops and tells you exactly which level to switch on — it never works around the limit. This is separate from the Settings ▸ MCP tiers, which govern *external* assistants; the level here is just for this in-app agent.

Raising the level **to Autonomous** never happens on a keystroke alone: Shift+Tab from Operate shows a notice with **Switch to Autonomous**, and pressing Shift+Tab again instead skips back to Observe. Lowering the level is always immediate.

## A few things you can ask

Once you're on **Operate**, try:

> *"List every todo spec in the API project, then launch the three highest-priority ones on separate rails and watch them."*
>
> *"How much did I spend this week, broken down by project?"*
>
> *"Create a spec for a dark-mode toggle in the web project, with a Contract Layer."*
>
> *"Something failed in the last batch — find the failed jobs and summarize why."*

Replies stream in smoothly and land formatted (headings, tables, lists), each with a small **copy** button. A status chip at the bottom shows what the agent is doing right now — *Thinking…*, *MCP · jobs*, *Terminal* — so you always know its state.

Code blocks show their language and have their own **copy** button. If you scroll up while the agent is still writing, a **New messages** pill appears above the box — click it to jump back to the latest reply.

## Handy touches

- **Click what it mentions.** In a project-pinned mission, spec numbers (`#12`) and job/run ids in the agent's replies are clickable chips — a spec opens the board's detail modal, a job id opens the live job view. If the reference no longer exists you get a quiet "not found" note.
- **One strip for your runs.** When the agent launches work, a single strip just above the message box follows it: what the run is doing in plain words ("Writing the spec from your changes"), how many runs finished, the time and the real cost so far (`—` until the provider bills it). When a run needs you — create the PR, retry, go back to Intent — the strip says so with an icon and words and offers that one action; click the strip to open the run's full card just above it (Esc closes it). With several runs, the strip shows the one that needs you first and a small switcher ("Rail 1 · Rail 2 · +1"). The conversation keeps only what happened — "Launched on Rail 1", "Rail 1 failed: …", "Delivered: PR #812" — and each line opens its run. Missions waiting for your decision show a dot in the mission list. Actions that start a new paid run (**Relaunch**, **Recover & retry**) or that other people see (Create PR, Publish) never fire from the strip: it opens the card with the focus on that button, so you confirm there.
- **The strip from the keyboard.** **⌥R** (**Alt+R** on Windows/Linux) jumps from the message box to the strip of the mission you are in; press it again to show or hide the run's details, and **Esc** takes you back to where you were. Outside a text field, **⌥[** and **⌥]** switch between runs. While the strip has focus, **P** pauses or resumes an Intent session and **H** hands it off; these letters never act from anywhere else. Press **?** for the full list.
- **Follow the work plan.** While the agent works, the **Plan** button opens its **Work plan**: what it set out to do and where it is now. It follows the agent's own task list live, step by step (Claude's task list, Codex's plan).
- **Prompt history.** With the box empty, press **↑**/**↓** to browse what you asked before (shown dimmed while you scroll); start typing to edit it, or hit Enter to send.
- **Edit the queue.** Sent more while the agent was busy? While messages are queued, **↑**/**↓** moves through *them* instead — the box shows the selected one, you edit it in place, and **Enter saves it back to the queue** (Esc cancels; your unsent draft comes right back).
- **Answer with a key.** When the agent offers choices, each chip carries a number: press **⌥1**…**⌥9** (**Alt+1**…**Alt+9** on Windows/Linux) with the box empty to pick one.
- **Undo a deleted queued message.** Deleting a queued message shows **Undo** for a few seconds; it puts the message back in the queue.
- **Minimize, don't lose.** Click the ✕ to drop the panel back to the bubble — the conversation keeps running. Reopen and you land at the latest message; nothing is re-typed.
- **New conversation.** The **+** button starts a clean thread; the history lives app-wide, above any single project.
- **Switch and archive missions.** The mission selector beside the project picker lists conversations newest-first, marks working agents and queued messages, and offers search above eight missions. Choose **Archive** to keep a finished mission and its history indefinitely; live missions must finish first. Archived missions open read-only. Choose **Restore** to resume messaging, or **Delete** and confirm to move an archived mission to **Recently deleted** for 30 days. **Undo** (or **⌘Z**) restores it to Archived.

In the expanded Mission sidebar, the filter icon beside **Projects** opens three choices: **All** (every mission not archived, the default), **Active** (only missions working right now) and **Archived**. The choice applies to Favorites, Unassigned and every project together and is remembered after reload. While **Active** or **Archived** is on, the icon stays lit with a dot, so you always know the list is filtered.

Favorite missions belong to the mission, not to one window: every Specrails window, the Companion app and the MCP see and change the same favorites.

- **Find a mission from anywhere.** Press **⌘K** (or the sidebar **Search** button in Agent Mode) and type any fragment you remember — a word from the title *or* from what was said inside. Missions match instantly by title from memory, and a heartbeat later the matches by content arrive with the matching passage highlighted, plus the pinned project and when it was last active. In Agent Mode missions are the first group; on the board they sit right after Projects. Enter opens the mission.

## Rail launch cards and run cards

- **Propose, then you press Play.** Ask the agent to put specs on a rail ("prepare #12 and #14 for a rail") and, instead of describing it, it hands you a **launch card**: the rail (or a brand-new one), the specs, engine, model, effort, profile, loop, optional target PR and base branch — all pre-filled with its recommendation and all editable. Change what you like and press **Play**. Say "launch it now" and it launches directly instead.
- **One card follows the run.** After Play the proposal freezes into a "Launched → Rail N" stub and a **run card** takes over: status, elapsed time, what the pipeline is doing, a log button and Stop. When the work is ready to review, the same card becomes the familiar PR card (create the PR, integrate locally, discard).
- **Failures speak up.** If a run fails or stalls, the card shows the reason in plain text and offers the real options — Resume, Recover, Approve, Relaunch, Discard — and the agent posts a short briefing explaining what happened and what it recommends. It never resumes or relaunches on its own; you decide from the card.
- **No git, no PR phase.** A project without a git repository (or without commits) still gets a run card — progress, log, failure and recovery — but there is no branch and no PR step; the card says so.
- **`@rail-N`.** Type `@` and pick a rail to reference it in your message, with its specs and whether it is free, busy or awaiting a decision.

## Sub-agents

Some providers can hand parts of a task to **sub-agents** — helpers that work in parallel and keep going after the agent replies. Sub-agents are **on by default**; turn them off per project if you want to keep each request's cost down, since they multiply what one request costs.

- **Turn them off per project.** Open the project's **Settings → Sub-agents** and switch off **Allow sub-agents in this project**. It covers that project's missions, explore and refinements; Implement pipelines are never affected. Missions without a project follow **Settings → AI providers → Allow sub-agents in missions without a project**.
- **Choose who runs them.** Under **Run sub-agents with**, the default **Same as the mission agent** lets the mission's own CLI launch them natively: fastest, and they share its prompt cache. Pick a provider, model and effort instead to mix providers — for example a Codex mission with Claude sub-agents. Missions already on that provider stay native with that model; on another provider Specrails launches each sub-agent itself, which starts colder and can cost more, but gives you more control and shows each one's real cost. Specrails asks you to confirm before switching, and those sub-agents carry a provider badge in the mission.
- **Watch them work.** The agents a reply launched appear as one compact line under that reply. It stays open while they work, and once they all finish it folds into a summary with the total time and tokens. Expand a row to read its result and what it cost, or to follow its activity live. Each launch stays at its point in the conversation, so later launches never mix with earlier ones. Stop a running agent from its row, or stop them all from the line.
- **The agent follows up on its own.** When background agents finish, the agent continues and posts what they found, marked *Continued after background agents*.
- **Changing the setting is safe.** A mission with agents still running applies the change once they finish; it tells you so and offers **Stop agents and apply now**.
- **Nothing restarts behind your back.** Agents interrupted by a restart stay marked as interrupted; **Relaunch** only drafts a message asking the agent to redo that work.

## Connectors in missions {#connectors}

Missions can use the connectors and MCP servers you already set up in each provider: your **claude.ai account connectors** (Google Drive, Gmail…) and the servers in `~/.claude.json` when the mission runs on Claude, the servers in `~/.codex/config.toml` when it runs on Codex, and Gemini's servers on Gemini. Open **Settings → AI providers → Connectors in missions** to see them, grouped by provider.

- **Everything starts on.** A connector you add later is on too. Switch off the ones your missions don't need: each one can add thousands of tokens to every request.
- **Sizes.** **Measure sizes** starts each local MCP server once and shows how many tools it has and roughly how many tokens their definitions take. Claude sends those definitions in full with every request; Codex only loads them when the agent looks a tool up, so on Codex a connector costs almost nothing until it's used.
- **Specrails' own MCP is never loaded twice.** If a provider config also lists the Specrails server, it is shown as always left out: the mission already has its own.
- **Some rows can't be switched.** A server turned off in the provider's own config stays off; a server you add through **External MCP servers** follows that setting; Kimi loads its servers itself.
- **Your own Claude MCP servers wait for tool search.** Claude missions don't load the servers in `~/.claude.json` yet: without on-demand tool loading, a big server (some have hundreds of tools) would fill the context. They load once Claude can look tools up on demand.
- **A change applies on the next turn.** That turn rebuilds the provider's prompt cache once, so it costs a little more. **Refresh** re-reads the provider configs.

## A few things to know

- **Operate and Autonomous cost money** because they run AI. The agent surfaces cost-incurring actions before doing them; keep the level at Observe or Edit if you just want to look and tidy.
- **The agent is app-wide**, not tied to the project you have open — that's why it has its own selector and its history isn't per-project.
- **It's only as capable as the MCP allows.** If a whole area seems off-limits, check that the MCP server is enabled.
