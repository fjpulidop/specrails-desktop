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
- The agent cannot work at all (its provider asks you to sign in, or its program does not start): it stops after two or three tries, and the Spec tells you why.
- The provider's usage limit, a lost connection or a used-up [spending limit](../insights/1-spend-and-limits.md#daily-budget): it waits and resumes. Waiting time does not count.
- The app restarts: the rail resumes.
- After the delivery, the pull request's checks fail or it no longer merges cleanly: it wakes the agent to fix them.

**What the supervisor did** in the Spec panel lists each of these, one line each.

A limited number of rails work at once; the rest show **Waiting to start** until a place frees up.

## Switch between them

- **From live to alone**: **Let it go on alone…**. Same conversation, same checkout; the agent goes on without asking.
- **From alone to live**: write in its conversation, or choose **Work with it live**. The supervisor stops pushing and the agent answers you.

## When a rail stops

A Spec built alone stops only when a rule stops it, or when it needs something only a person has (a key, an account, a permission). It stops cleanly: the agent records where it is, the work stays in its checkout, and the Spec says **Stopped by** and the rule. The inbox shows it, with three choices:

- **Take it up live**: go on with the agent in the conversation.
- **Relaunch with more margin…**: give it what it lacked, such as a higher limit, and launch it again. It goes on where it stopped: the same work, decisions and findings.
- **Discard**: drop the Spec. Its work stays and it can be restored.

## The rails list {#rails-list}

**Rails** lists every Spec the agent builds alone: on the right half of the Board, and in a mission's side panel. Each row shows its state (**Waiting to start**, **Working alone**, **Delivering**, **Watching the checks**, paused for a usage limit, the connection or a spending limit, **Delivered** or **Stopped**), the time and spend against its limit, and the supervisor's last line. Click a row to open its conversation. A Spec of a chain shows in its chain's card instead, with the same facts.
The list has two tabs. **Active** is what is under way, waits for you or is still to be merged, and the plans not launched yet. **Archived** is what was completed or cancelled, the newest first: click a chain to see its Specs. Each thing moves from one to the other by itself.


When a rail delivers or stops, or asks to amend a criterion, you get a notification on the desktop, and on your phone while Companion is open.

With Companion closed, your phone can tell you [through the cloud](../cloud/4-phone-and-notices.md#notices).
