# Work with several missions

Talking to the agent is the main way to work with Specrails. This page covers where the chat is, how to keep several missions side by side, and what a mission uses.

## Where the chat is

- **In Mission** (where you start), the mission is the chat. It fills the window, and the left sidebar lists your projects and missions.
- **In the Board**, the agent waits in a floating bubble. Click it, or press **Cmd+Shift+A** (**Ctrl+Shift+A** on Windows and Linux), to talk while you look at the board.
- **On another of your computers**, for a project in a cloud profile, you can read the missions that are on this one, and [continue them there](../cloud/2-several-computers.md#continue-here). Only one computer at a time writes in a mission.

## See what a mission uses

**Usage**, next to the message box, shows the tokens and cost of the mission, by agent: the main agent and its sub-agents. It warns you when the conversation fills most of the agent's window. When it is nearly full, `/compact` (or **Start fresh with a summary**) begins a new session that knows only a summary of the mission. Your history stays.

## Work in several missions side by side

- **Open one next to another.** Drag a mission from the sidebar onto the one you are in. Or right-click it and choose **Split view**, **Open to the right** or **Open below**.
- **Start a new one beside it.** Use the arrow next to **New mission**: **Open to the right**, **Open below** or **Open in a new window**.
- **Arrange them.** **Split and arrange panes**, at the top of each mission, moves, swaps, maximizes or closes a pane. Drag the line between two panes to resize them. Closing a pane never stops the mission.

## Keep your missions in order

- **Rename:** double-click the name in the sidebar.
- **Filter:** the icon beside **Projects** shows **All**, **Active** (working right now) or **Archived** missions.
- **Favorites:** **Add to favorites** keeps a mission at the top. Your phone shows [the same favorites](../integrations/4-mobile-companion.md).
- **Archive** keeps a finished mission read-only until you **Restore** it. The deleted missions of a project stay in its **Recently deleted** for 30 days.

Select text in a mission to use it again: **Ask about this** (a side question that is not saved), **Add to mission** or **Start a separate mission**.

## Sub-agents {#sub-agents}

Some providers split a task among sub-agents that work in parallel. They are on by default, and each one adds to the cost. Turn them off in **Project settings ▸ Sub-agents**, or choose there, under **Run sub-agents with**, another provider and model for them.

## Connectors

Missions can use the connectors and MCP servers you set up in Claude or Codex. They start on, and some add thousands of tokens to every request. **Settings ▸ AI providers ▸ Connectors in missions** lists them: switch off the ones you don't need. **Measure sizes** estimates how much each one adds.
