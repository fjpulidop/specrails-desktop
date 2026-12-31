# Your first mission

A mission is a conversation with an agent about your project. You say what you want; the agent reads the project, defines it with you as a Spec, and builds it.

## Start one

Choose **New mission**, or **New Spec** on the Board: both open a conversation in the project. Before you send, check:

- **The project** the agent works on.
- **The agent**: Claude, Codex, Gemini, Kimi or a [local engine](../integrations/1-ai-providers.md), with its model and its effort. Each mission keeps its own; you can change them at any time, and `/model` and `/effort` do it from the message box.

## Give the agent a useful brief

Describe the outcome, not the solution. For example: “Users who forget their password can't get back in. I want them to manage on their own, without writing to us.” Mention limits, existing behavior and how you will judge the result.

In the message box:

- **@** references a file or a Spec; `@spec:` and `@file:` narrow the list. If your project has several repositories, check the repository name when files share a name.
- **/** shows the commands: `/model`, `/effort`, `/plan`, `/compact` (or `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` and `/help`.
- **+** attaches files or a browser capture. Never attach passwords or keys.

## From conversation to Spec

While you define what to build, the agent only reads: it can look at your code but cannot change it. When it knows enough, it shows you an **Intent** on one card: what will be true when it is done, what is yours to decide and what it will do if you say nothing. You change what you want and say yes once. See [from Intent to Spec](2-from-intent-to-spec.md).

Your yes saves it as a Spec and has it built. **Build it now** does so in this same conversation, with you; **Leave it to build alone** leaves it on a rail, and you go on here with something else. See [live or alone](../building/1-live-or-alone.md).

## While the agent works

In a mission of a project, a message you send while the agent works reaches it at its next step. To leave one for the next turn, start it with `/queue`. **Esc** interrupts the turn. See [queue and steer](3-steering-and-receipts.md).

**Plan** shows the agent's task list as it advances. What the agent writes appears as it writes it, and what it does between two texts is one line you can open.

Next: [from Intent to Spec](2-from-intent-to-spec.md).
