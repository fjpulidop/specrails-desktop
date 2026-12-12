# Queue, steer and understand the checks

You can prepare the next message while an agent is working, or steer it right away. Sending a message never stops the agent.

## Queue or steer

Send during a run queues the message for the next turn. Pending messages offer **Steer**, deletion and **Edit**. With the composer empty, **↑**/**↓** also walks the queue so you can edit a queued message in place; deleting one shows **Undo** for a few seconds. Editing uses the composer so its references, attachments and draft can be recovered. Once delivery is in progress, those actions are disabled to avoid changing an input the agent may already have received.

With Claude and Codex, the agent receives a steered message while it works. Other engines receive it at the next safe point, or at the start of the next turn. Steering does not undo what the agent has already done.

## Read the delivery receipts

| Icon | Meaning |
| --- | --- |
| One gray check | **Sent to agent**: preparing delivery |
| Two gray checks | **Delivered to agent**: the message arrived |
| Two green checks | **Read by agent**: the agent confirmed it read the message |

Hover over the receipt for its explanation. A later model response does not automatically prove that a correction was read. **Delivery unconfirmed** is not silently replayed; inspect the message before deciding what to send again.

Use **Stop** when you want the agent to stop working.

To limit what the agent may do by itself, change its [permission level](1-first-mission.md#permission-levels).

## Keyboard and commands

**Esc** interrupts the running turn: a toast offers **Undo** for a moment, and a second **Esc** stops it at once. **⌘↵** (Ctrl+Enter on Windows and Linux) sends even with a menu open, and **⌘K** (Ctrl+K) puts the cursor back in the composer.

Type **/** at the start of the composer for commands: `/model`, `/effort`, `/plan`, `/compact` (or `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` and `/help`. Any other text that starts with **/** is sent to the agent as you typed it. Type **@** to mention a file, spec or run: `@spec:`, `@run:` and `@file:` narrow the list, and the letters only need to be in order (`@agcomp` finds `AgentComposer.tsx`).

While the agent works, each tool call appears as a row with its duration; select it to see the whole input and output. File edits show their changes inline.
