# Your first mission

A mission is a conversation with an agent about your project. You say what you want; the agent reads the project, defines it with you as a Spec, and builds it.

## Start one

Choose **New mission**, or **New spec** on the Board: both open a conversation in the project. Before you send, check:

- **The project** the agent works on.
- **The agent**: Claude, Codex, Gemini, Kimi or a [local engine](../integrations/1-ai-providers.md), with its model and its effort. Each mission keeps its own; you can change them at any time, and `/model` and `/effort` do it from the message box.

## Give the agent a useful brief

Describe the outcome, not the solution. For example: “Users who forget their password can't get back in. Agree with me on what counts as done before you build anything.” Mention limits, existing behavior and how you will judge the result.

In the message box:

- **@** references a file or a Spec; `@spec:` and `@file:` narrow the list. If your project has several repositories, check the repository name when files share a name.
- **/** shows the commands: `/model`, `/effort`, `/plan`, `/compact` (or `/fresh`), `/interrupt`, `/steer`, `/queue`, `/cost` and `/help`.
- **+** attaches files or a browser capture. Never attach passwords or keys.

## From conversation to Spec

While you define what to build, the agent only reads: it can look at your code but cannot change it. When it knows enough, it writes an **Intent** card. You correct it, accept its criteria and save it as a Spec. See [from Intent to Spec](2-from-intent-to-spec.md).

Once saved, the Spec is built in this same conversation, with you (**Build it live**), or by the agent alone (**Launch on a rail…**). See [live or alone](../building/1-live-or-alone.md).

## While the agent works

Sending a message while the agent works queues it for the next turn. To correct the agent now, use **Steer** on the waiting message. **Esc** interrupts the turn. See [queue and steer](3-steering-and-receipts.md).

**Plan** shows the agent's task list as it advances, and each tool call appears as a row you can open.

Next: [from Intent to Spec](2-from-intent-to-spec.md).
