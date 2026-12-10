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
