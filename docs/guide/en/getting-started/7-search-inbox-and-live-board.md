# Search, the inbox and the live board

Three places help you keep track of several projects at once: the command palette finds things and runs actions, the **Needs attention** inbox lists what waits for you, and the live board shows every run in one view.

## Search and act with ⌘K

Press **Cmd+K** (**Ctrl+K** on Windows and Linux). With an empty box, **Jump back in** lists your most recent missions and jobs; **Cmd/Ctrl+1** to **6** opens one directly. Type to search missions, projects, specs and recent jobs, or start with a prefix to search one source:

| Prefix | Searches |
| --- | --- |
| `#` | Specs of the open project; `#12` finds spec 12 |
| `@` | Missions, by title and conversation content |
| `/` | Desktop and project settings, opened at the right block |
| `f:` | Files of the open project |
| `log:` | A compact index of job logs: commands, loop names, phases and failure diagnoses |
| `?` | This guide's pages and headings |
| `>` | Actions: new spec, launch or move a spec, open its review, hand off or pause an Intent, switch theme or mode, run a loop, undo and more |

Matching ignores case and accents. Actions only appear where they work, and each shows its keyboard shortcut.

## Answer the inbox {#inbox}

The **Inbox** button in the title bar (**Cmd+Shift+I**, **Ctrl+Alt+I** on Windows and Linux) opens **Needs attention**: reviews ready to decide, questions an agent is waiting on, failed or blocked runs, runs paused at a spend limit, Jira updates that could not sync, paused milestones and mission cards waiting for your decision, grouped by project.

Each row has one main button, such as **Open review**, **Answer**, **Resume**, **Retry** or **Raise limit**. **More actions** offers **Snooze 1 hour**, **Snooze until tomorrow**, **Done**, **Mark as read** or **Mark as unread**, and muting the project. A snoozed or done item comes back by itself if its state changes.

## Watch every run on the live board {#live-board}

Open the **Live board** from the title bar or with **Cmd+Shift+B** (**Ctrl+Shift+B**). **By status** shows **Needs attention** (the same items and count as the inbox), **In progress** and **Done today**; **By mission** groups runs under the mission that launched them. Each card shows the run's state, step, engine, elapsed time, cost when known and the same main action as the inbox. A run's cost is marked with **~** when it is an estimate. Filter by project, kind or engine. In the native app the board opens as its own window, so you can keep it on a second screen.

## Choose your notifications {#attention}

Specrails tells you when something needs you. How it tells you depends on where you are:

- **Away from the app**: a system notification.
- **In the app, somewhere else**: a small toast.
- **Already looking at it**: nothing. A stalled run is the exception: it always notifies you.

In **Settings ▸ Notifications**, **Notify me** turns everything on or off. Under **Tell me about**, choose what you hear:

| Category | You hear about it when |
| --- | --- |
| **Questions and replies** | An agent waits for your answer, or a mission replied |
| **Reviews ready** | A delivery or pull request waits for your decision |
| **Failures** | A run failed, got blocked or stopped moving |
| **Spending limits** | A run paused at a spending limit or at the provider's usage limit |
| **Finished jobs** | A job completed while you were away from the app |

You can also add a sound, hide the **Dock badge** (how many inbox items you have not seen) or turn a project off. Items of a muted project still show in the inbox.
