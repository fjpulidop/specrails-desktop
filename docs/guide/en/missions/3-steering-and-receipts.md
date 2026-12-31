# Queue, steer and read the receipts

You can prepare the next message while an agent is working, or steer it right away. Sending a message never stops the agent.

## Queue or steer

In a mission of a project, what you write while the agent works goes into what it is doing: it reads your message at its next step, without stopping. To leave a message for the next turn, start it with `/queue`. In a mission without a project, whatever you send while the agent works waits for the next turn.

Messages that wait offer **Steer**, deletion and **Edit**. With the message box empty, **↑**/**↓** also walks the queue so you can edit a queued message in place; deleting one shows **Undo** for a few seconds. Once delivery is in progress, those actions are disabled to avoid changing an input the agent may already have received.

With Claude and Codex, the agent receives a steered message while it works. Other engines receive it at the next safe point, or at the start of the next turn. Steering does not undo what the agent has already done.

Writing in the conversation of a Spec that is being built alone brings it back to live: the agent answers you and stops going on by itself. See [live or alone](../building/1-live-or-alone.md).

## Read the delivery receipts

| Icon | Meaning |
| --- | --- |
| One gray check | **Sent to agent**: preparing delivery |
| Two gray checks | **Delivered to agent**: the message arrived |
| Two green checks | **Read by agent**: the agent confirmed it read the message |

Hover over the receipt for its explanation. A later model response does not automatically prove that a correction was read. **Delivery unconfirmed** is not silently replayed; inspect the message before deciding what to send again.

## Keyboard and commands

**Esc** interrupts the running turn: a toast offers **Undo** for a moment, and a second **Esc** stops it at once. **⌘↵** (Ctrl+Enter on Windows and Linux) sends even with a menu open, and **⌘K** (Ctrl+K) puts the cursor back in the message box.

Type **/** at the start of the message box for commands: `/model`, `/effort`, `/plan`, `/compact` (or `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` and `/help`. Any other text that starts with **/** is sent to the agent as you typed it. Type **@** to mention a file or a Spec: `@spec:` and `@file:` narrow the list, and the letters only need to be in order (`@agcomp` finds `AgentComposer.tsx`).

While the agent works, what it writes appears as it writes it, and what it does between two texts is one line: what it read, ran and edited, and how long it took. Open the line to see each step with its input and output. File edits show their changes there.

A long answer that arrives all at once stays at its first line, so that you can read it from the start; **Go to the end** takes you down. If you scroll up, the conversation stays where you left it. Pictures appear in the conversation: the ones you attach, in your message, and the ones the agent shows from the files of your project, in its answer. Click one to see it whole.
