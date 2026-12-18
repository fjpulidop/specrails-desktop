# Find your way around

Specrails has two modes for the same project. Mission, where you start, is a conversation with an agent. The Board shows your specs and the runs that build them.

## Mission or Board

Switch with **Mission** and **Board** at the top of the left sidebar. Nothing is lost: a spec created in a mission is on the Board, and a run started on the Board is in the mission's side panel. On a new install the switch appears with your first spec or rail; see [what appears when](9-glossary.md#interface-level).

| | Mission | Board |
| --- | --- | --- |
| **What you see** | A conversation | Lists of specs, and rails that run them |
| **How you work** | You say what you want; the agent does it or proposes it | You pick specs, put them on rails and launch them |
| **Best for** | Exploring, deciding, small changes, not knowing where to start | Planning many specs, running several at once |
| **Who launches runs** | The agent, within the level you allow, or you | You |

A good rule: start in Mission. Go to the Board when you know what to build and want to organize or run several specs. You can still ask the agent from the Board: **Cmd+Shift+A** (**Ctrl+Shift+A**) opens the agent chat there.

## Mission

Choose **New mission** and write what you want in the composer. Before you send it, check three things:

- **The project** the agent will work on, and the AI model and effort.
- **The level**: what the agent may do. Click it or press **Shift+Tab** to change it. A new installation starts at **Autonomous**.

| Level | The agent can |
| --- | --- |
| **Observe** | Only read |
| **Edit** | Create and change things you can undo |
| **Operate** | Also launch AI runs, which cost money |
| **Autonomous** | Also delete and stop things |

- **Start from a problem**, if you are not sure what to ask: the agent agrees the [intent](../missions/6-intent-mode.md) with you first.

The **side panel** on the right opens the work without leaving the conversation: **Jobs**, **Specs**, **Analytics**, **Browser**, **Terminal** and **Files**. It starts hidden; show it with the button at the right end of the title bar.

Next: [your first mission](../missions/1-first-mission.md).

## Board

The Board shows the project's [specs](../specs/1-specs-and-the-backlog.md) and its [rails](../pipeline/1-rails-and-jobs.md). Add a spec, drag it onto a rail and press play. The rail builds it in a separate copy of your code, so several rails can run at once. When a run ends, the rail asks for your review.

On the Board, the right sidebar has the project's pages: **Dashboard**, **Jobs**, **Analytics**, **Code** and **Project settings**.

## What both modes share

- **Left sidebar**: the mode switch, **Loops**, **Plugins**, and your projects with their missions. Each sidebar is either shown or hidden. Use the buttons at the ends of the title bar; drag a sidebar's edge to resize it.
- **Title bar**: **Live board**, **All-projects analytics**, **Companion**, **Docs**, **Settings** and the **Inbox**. With a Graphite theme, a sun or moon switches light and dark. See [search, inbox and live board](7-search-inbox-and-live-board.md).
- **Back** and **Forward** buttons in the title bar return to places you visited. Right-click one for a list.

In the native app, Settings opens as a window of its own, and so can a [mission](../missions/5-mission-windows.md). In Mission, so do Loops, Plugins and a job's details.

## The status bar

The bar at the bottom stays empty while there is nothing to say:

- **Connection** reads **Reconnecting…** or **Offline** only when the app loses its local server.
- **Update** appears when a new version is ready. See [updates](../settings/5-updates.md).
- **Plan usage** shows the provider closest to its subscription limit: amber from 80 %, red from 90 %. Click it for details.
- **App resources** appears while work runs: CPU, memory and processes. In the native app, **Keep computer awake** is here too.
- The **terminal toggle** opens the [project terminal](../insights/2-the-integrated-terminal.md).

## Keyboard shortcuts {#shortcuts}

Press **?** for the full list; its search box also searches this guide. On Windows and Linux, use **Ctrl** for **Cmd** and **Alt** for **Option**, unless the table says otherwise.

| Keys | What it does |
| --- | --- |
| **Cmd+K** | Search and run actions |
| **Cmd+B**, **Option+Cmd+B** | Show or hide the left or right sidebar |
| **Cmd+J** | Show or hide the terminal |
| **Cmd+Shift+I** (**Ctrl+Alt+I**) | Inbox |
| **Cmd+Shift+B** | Live board |
| **Option+Cmd+1** to **9** | Switch project |
| **Cmd+[**, **Cmd+]** (also **Alt+←**, **Alt+→**) | Back, forward |
| **Cmd+Z** | Undo the last change |

In a mission:

| Keys | What it does |
| --- | --- |
| **Shift+Tab** | Change the agent's level |
| **↑** | Recall your last prompt, from an empty composer |
| **Option+R** | Jump to the mission's run strip |
| **P**, **H** | Pause or hand off the Intent, with the run strip focused |
| **Option+Cmd+[**, **Option+Cmd+]** | Move between split panes |
| **Cmd+Shift+Enter** | Maximize or restore a pane |

On the Board:

| Keys | What it does |
| --- | --- |
| **Cmd+1** to **5** | Dashboard, Jobs, Analytics, Agents, Code |
| **Cmd+Shift+A** | Agent chat |
| **X** | Select the focused spec |
| **M** | Move the focused spec to a status or a rail |
| **Cmd+A** | Select every spec in the column |
