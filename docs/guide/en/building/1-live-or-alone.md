# Build a Spec live or alone

One agent builds a Spec, from start to delivery, in the Spec's own conversation. It works in a checkout of its own, on its own branch, never in your project folder. It can read, plan, write code, run the project and its tests, and use sub-agents. What changes is whether you are there.

## Live

Choose **Build it now**, on the Intent or on a saved Spec. You stay in the conversation (the panel says **With you**) and the agent asks you before it:

- amends a criterion,
- fixes something outside the Spec,
- opens the pull request: when everything passes, **Everything passes. Deliver it?** waits for your **Deliver**.

It asks about doubts that would change the result. What you ask for along the way goes into the Spec in your own words, and is shown to be met like the rest. There is no limit on time or spend by default: you are watching.

## Alone, on a rail

Choose **Leave it to build alone**. An Intent goes straight to a rail with the project's rules; **Limits…** shows them to you first. On a saved Spec, **Leave it to build alone…** opens the dialog: the Spec's **limit** (the most time the agent may work and the most it may spend) and the other rules under **More rules**. **Launch** starts it (the panel says **On a rail**).

If you have more than one computer and the project is in a cloud profile, the dialog also has **Where**: this computer or [another one of yours](../cloud/3-ask-another-computer.md#where).

Nobody is present, so the agent does not ask: it decides and records why, fixes whatever stands between it and the delivery, and delivers by itself. A **supervisor** keeps it going within the Spec's [rules](2-rules-and-limits.md):

- A turn that ends without a delivery: it tells the agent to go on.
- Most of the limit used: it tells the agent to get to a delivery.
- The same failure again and again: first a warning to change approach, then a stop.
- Something the agent needs is missing for now, such as the connection or room in the provider's plan: it waits, keeps trying and goes on by itself.
- The app restarts: the rail resumes.
- After the delivery, the pull request's checks fail or it no longer merges cleanly: it wakes the agent to fix them.

**What the supervisor did** in the Spec panel lists each of these, one line each.

Two rails work at once, unless you choose another number, up to four, in **Rails at once** (**Settings**). The rest show **Waiting for a place** until one frees up.

## While a rail waits {#waits}

What passes does not stop a Spec. It shows **Paused** and why, with the time of its next try, and goes on by itself as soon as its agent gets an answer:

| What it says | What it waits for |
| --- | --- |
| **Paused: usage limit** | Room in the provider's plan |
| **Paused: no connection** | The network |
| **Paused: service down** | The provider's service |
| **Paused: sign-in needed** | Your sign-in: the [inbox](../getting-started/7-the-inbox.md) says what to do |
| **Paused: the agent is failing** | Its agent to work again. If that takes half an hour, the inbox tells you |
| **Paused: spending limit** | A [spending limit](../insights/1-spend-and-limits.md#daily-budget) to reset, or you to raise it |

It tries again after a minute, then less and less often, and at least every half hour. One Spec tries for all the ones that wait for the same thing. **Retry** tries right away.

The time it waits does not count towards the limit, and neither do the hours your computer sleeps. While it waits for something that comes back by itself, Specrails keeps the computer awake, for six hours at most. A laptop with its lid closed sleeps all the same, and the rails go on when you open it.

A finished Spec that cannot be delivered, because there is no connection or Git asks you to sign in, keeps its work and is delivered as soon as it can be.

## Switch between them

- **From live to alone**: **Let it go on alone…**. Same conversation, same checkout; the agent goes on without asking.
- **From alone to live**: write in its conversation, or choose **Work with it live**. The supervisor stops pushing and the agent answers you. If you only write, and nobody writes again for half an hour, the agent goes on alone; with **Work with it live** it stays with you.

## When a rail stops

A Spec built alone stops only when a rule stops it, or when it needs something only a person has (a key, an account, a permission). It stops cleanly: the agent records where it is, the work stays in its checkout, and the Spec says **Stopped by** and the rule. If its last turn failed, it also says what the provider answered. The inbox shows it, with three choices:

- **Take it up live**: go on with the agent in the conversation.
- **Relaunch with more margin…**: give it what it lacked, such as a higher limit, and launch it again. It goes on where it stopped: the same work, decisions and findings.
- **Discard**: drop the Spec. Its work stays and it can be restored.

## The rails list {#rails-list}

**Rails** lists every Spec the agent builds alone: on the right half of the Board, and in a mission's side panel. Each row shows its state (**Waiting for a place**, **Working alone**, **Delivering**, **Watching the checks**, **Paused** and why, with **Retry**, **Delivered** or **Stopped**), the time and spend against its limit, and the supervisor's last line. Click a row to open its conversation. A Spec of a chain shows in its chain's card instead, with the same facts.
The list has two tabs. **Active** is what is under way, waits for you or is still to be merged, and the plans not launched yet. **Archived** is what was completed or cancelled, the newest first: click a chain to see its Specs. Each thing moves from one to the other by itself.

When a rail delivers or stops, asks to amend a criterion or needs you to sign in, you get a notification on the desktop, and on your phone while Companion is open.

With Companion closed, your phone can tell you [through the cloud](../cloud/4-phone-and-notices.md#notices).
