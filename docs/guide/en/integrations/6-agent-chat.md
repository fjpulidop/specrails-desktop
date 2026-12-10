# Talk to the agent

Talking to the agent is the main way to work with Specrails. Each conversation is a **mission**: you say what you want, and the agent reads your project, writes specs, launches work and brings you the decisions.

## Where the chat is

- **In Mission** (where you start), the mission is the chat. It fills the window, and the left sidebar lists your projects and missions.
- **In the Board**, the agent waits in a floating bubble. Click it, or press **Cmd+Shift+A** (**Ctrl+Shift+A** on Windows and Linux), to talk while you look at the board.

## Ask for something

Describe the result you want and the limits. Type `@` to add a file, a rail or other context, and `#` to add a spec. Spec numbers and run ids in the replies are links.

To build a change together with the agent, start from the problem: see [Intent](../missions/6-intent-mode.md).

If the agent is busy, your message waits its turn. You can edit it, delete it or use **Steer** to deliver it without stopping the agent. See [steering](../missions/2-steering-and-receipts.md).

## Choose what the agent may do

The level beside the message box sets the limit. Press **Shift+Tab** to change it. Each level includes the ones before it:

| Level | What it can do |
| --- | --- |
| **Observe** | Read only; nothing changes |
| **Edit** | Create and edit specs and settings |
| **Operate** | Launch AI work that costs money |
| **Autonomous** | Delete and stop things |

Missions start in **Autonomous** until you choose another level; after that, Specrails remembers your choice. Going up to **Autonomous** asks you to confirm. If an action needs a higher level, the agent stops and tells you which one.

## Follow the work

**Plan** shows the agent's task list as it advances. When it launches a run, a strip above the message box shows what the run is doing, the time and the cost so far, and offers what it needs from you. Click the strip to see the whole run.

## See how full the context is

The small ring next to the message box shows how much of the mission the AI still has in view. Click it for the figures. When it is nearly full, **Start fresh with a summary** begins a new session that knows only a summary of the mission. Your history stays.

## Work in several missions side by side

- **Open one next to another.** Drag a mission from the sidebar onto the one you are in. Or right-click it and choose **Split view**, **Open to the right** or **Open below**.
- **Start a new one beside it.** Use the arrow next to **New mission**: **Open to the right**, **Open below** or **Open in a new window**.
- **Arrange them.** **Split and arrange panes**, at the top of each mission, moves, swaps, maximizes or closes a pane. Drag the line between two panes to resize them. Closing a pane never stops the mission.

## Keep your missions in order

- **Rename:** double-click the name in the sidebar.
- **Filter:** the icon beside **Projects** shows **All**, **Active** (working right now) or **Archived** missions.
- **Favorites:** **Add to favorites** keeps a mission at the top. Your phone shows [the same favorites](4-mobile-companion.md).
- **Archive** keeps a finished mission read-only until you **Restore** it. Deleted missions stay in **Recently deleted** for 30 days.

Select text in a mission to use it again: **Ask about this** (a side question that is not saved), **Add to mission** or **Start a separate mission**.

## Sub-agents

Some providers split a task among sub-agents that work in parallel. They are on by default, and each one adds to the cost. Turn them off in **Project settings ▸ Sub-agents**, or choose there, under **Run sub-agents with**, another provider and model for them.

## Connectors

Missions can use the connectors and MCP servers you set up in Claude or Codex. They start on, and some add thousands of tokens to every request. **Settings ▸ AI providers ▸ Connectors in missions** lists them: switch off the ones you don't need. **Measure sizes** estimates how much each one adds.
