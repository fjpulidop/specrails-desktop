# The inbox {#inbox}

The **Inbox** button in the title bar (**Cmd+Shift+I**, **Ctrl+Alt+I** on Windows and Linux) opens **Needs attention**: everything, in every project, that waits for you. Nothing in it moves until you answer.

## What it lists

| Item | What waits for you |
| --- | --- |
| **An Intent waits for your word**, **One question waits for you** | An Intent, or a whole plan, has been read and waits for your yes, or for an answer only you can give |
| **It could not start** | You said yes to building a Spec or a plan, and something kept it from starting. The row says what |
| **Spec stopped** | A Spec built alone stopped, and says which rule stopped it. Take it up live, relaunch it with more margin or discard it |
| **Change to a criterion asked** | The agent asks to add, change or retire a criterion. Accept or reject it |
| **Ready: waits for your word** | A Spec built live passed every check and waits for your go-ahead to deliver |
| **Review findings still block it** | The reviews ran out with findings that block. Deliver with the findings in sight, or go on working |
| **Plan finished** | Every Spec of a [plan](../building/4-chains.md) is built, and what they delivered is not merged yet. You are told once, for the whole plan. Open it to see what was built and to merge it |
| **Chain waiting on a stopped Spec**, **Chain held** | A [chain](../building/4-chains.md) cannot go on until you act |
| **Nobody is building it any more** | The computer that was building a Spec or a chain is no longer one of yours. You can [continue it on this one](../cloud/2-several-computers.md#continue-here) |
| **Work paused** | A spending limit is used up: rails wait until it resets or you raise it. See [spending limits](../insights/1-spend-and-limits.md#daily-budget) |
| **Sign-in needed**, **The agent keeps failing**, **Git needs you** | The Specs built alone need an agent, or Git, and only you can put it right. The row says what to do and stands for all of them: do it, press **Retry** and they [go on](../building/1-live-or-alone.md#waits) |
| **Connection lost · waiting for you** | A mission could not reach its AI provider and has stopped trying. Open it to try again |

Items are grouped by project. Each row has one main button, such as **Open Spec**, **Open chain**, **Open mission**, **Retry** or **Raise limit**. **More actions** offers **Snooze 1 hour**, **Snooze until tomorrow**, **Done**, **Mark as read** or **Mark as unread**, and muting the project. A snoozed or done item comes back by itself if its state changes.

What waits for you on another of your computers is not listed here: it shows in its Spec or its mission. See [work from several computers](../cloud/2-several-computers.md).

The same items reach your phone in [Companion](../integrations/4-mobile-companion.md) and any assistant connected through [MCP](../integrations/5-mcp-server.md).

With Companion closed, your phone can also tell you what needs you [through the cloud](../cloud/4-phone-and-notices.md#notices).

## Choose your notifications {#attention}

Specrails tells you when something needs you. How it tells you depends on where you are:

- **Away from the app**: a system notification.
- **In the app, somewhere else**: a small toast.
- **Already looking at it**: nothing.

In **Settings ▸ Notifications**, **Notify me** turns everything on or off. Under **Tell me about**, choose what you hear about: questions and replies, reviews ready (a delivery that waits for you), failures (a Spec that stopped, or cannot go on without you), spending limits, and finished work while you are away.

You can also add a sound, hide the **Dock badge** (how many inbox items you have not seen) or turn a project off. Items of a muted project still show in the inbox.
