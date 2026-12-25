# Find your way around

Specrails has two modes for the same project. Mission, where you start, is a conversation with an agent. The Board shows your Specs and the rails that build them.

## Mission or Board

Switch with **Mission** and **Board** at the top of the left sidebar. Nothing is lost: a Spec saved in a mission is on the Board, and a Spec launched from the Board opens its own conversation. On a new install the switch appears with your first Spec; see [what appears when](8-glossary.md#interface-level).

| | Mission | Board |
| --- | --- | --- |
| **What you see** | A conversation | Your Specs, and the rails building them |
| **How you work** | You say what you want; the agent defines it with you and builds it | You look over every Spec at once, launch, chain and follow them |
| **Best for** | Exploring, deciding, building with the agent | Seeing everything, leaving several Specs building at once |

A good rule: start in Mission. Go to the Board to see where every Spec stands.

## Mission

Choose **New mission**, pick the project, the AI model and the effort, and write what you want. See [your first mission](../missions/1-first-mission.md).

The **side panel** on the right opens the work without leaving the conversation: **Rails**, **Specs**, **Analytics**, **Browser**, **Terminal** and **Files**. It starts hidden; show it with the button at the right end of the title bar.

## Board

The Board shows the project's [Specs](../specs/1-specs-and-the-board.md), each card with the state of its Spec. Beside them, the [rails](../building/1-live-or-alone.md#rails-list) list the Specs the agent is building alone, with [chains](../building/4-chains.md) above them. **New spec** opens a new mission: every Spec is born from a conversation.

The right sidebar has the project's pages: **Dashboard**, **Analytics**, **Code** and **Project settings**.

## What both modes share

- **Left sidebar**: the mode switch, **Plugins**, and your projects with their missions. Each sidebar is either shown or hidden. Use the buttons at the ends of the title bar; drag a sidebar's edge to resize it.
- **Title bar**: **All-projects analytics**, **Companion**, **Docs**, **Settings** and the [inbox](7-the-inbox.md). With a Graphite theme, a sun or moon switches light and dark.
- **Profiles**, at the left of the title bar, chooses which projects you see: the ones that are only on this computer, or the ones of a [cloud profile](../cloud/1-profiles.md).
- **Back** and **Forward** buttons in the title bar return to places you visited. Right-click one for a list.

In the native app, Settings opens as a window of its own, and so can a [mission](../missions/5-mission-windows.md).

## Search and act with ⌘K

Press **Cmd+K** (**Ctrl+K** on Windows and Linux). With an empty box, **Jump back in** lists your most recent missions; **Cmd/Ctrl+1** to **6** opens one directly. Type to search missions, projects and Specs, or start with a prefix to search one source:

| Prefix | Searches |
| --- | --- |
| `#` | Specs of the open project; `#12` finds Spec 12 |
| `@` | Missions, by title and conversation content |
| `/` | Desktop and project settings, opened at the right block |
| `f:` | Files of the open project |
| `?` | This guide's pages and headings |
| `>` | Actions |

Matching ignores case and accents. Actions only appear where they work, and each shows its keyboard shortcut.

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
| **Option+Cmd+1** to **9** | Switch project |
| **Cmd+[**, **Cmd+]** (also **Alt+←**, **Alt+→**) | Back, forward |
| **Cmd+Z** | Undo the last change |

In a mission:

| Keys | What it does |
| --- | --- |
| **↑** | Edit a queued message, from an empty composer |
| **/**, **@** | Commands, mentions |
| **Esc** | Interrupt the agent's turn |
| **Option+Cmd+[**, **Option+Cmd+]** | Move between split panes |
| **Cmd+Shift+Enter** | Maximize or restore a pane |

On the Board:

| Keys | What it does |
| --- | --- |
| **J**, **K** | Next, previous Spec |
| **X** | Select the focused Spec |
| **M** | Move the focused Spec |
| **Cmd+A** | Select every Spec in the column |
