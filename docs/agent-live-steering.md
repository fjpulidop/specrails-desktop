# Messages during a mission

You can keep writing while the agent works, for example "include frontend and backend" or "keep the current API compatible". In a mission of a project the message reaches the agent at its next step, without stopping it: what you add is about what it defines or builds with you. Start it with `/queue` to leave it for the next turn. In a mission without a project, a message sent during a turn waits in a queue for the next one. Each queued message has its own controls:

- **Steer**: sends it to the agent now, without stopping the model. The other messages keep their place.
- **Delete**: removes it before it runs.
- **⋯ → Edit**: puts its text back in the composer, with its attachments and references.

Send and Stop stay available. Once a message is being delivered its controls are disabled, so text already on its way to the provider cannot change.

With **Claude and Codex**, a steered message goes through the provider's own channel during the turn; it does not wait for a Specrails tool call. Claude takes it in after the tools it is running; Codex receives it as an update of the active turn (`turn/steer`). No running tool is killed for it. The conversation keeps its order: the earlier answer, your message, then the agent's continuation.

If the agent is waiting with `specrails_wait`, your message ends that wait at once. What it was watching keeps going.

## States

- **Queued**: waits for the next turn. You can edit, delete or steer it.
- **One grey check** ("Sent to the agent"): sent from the mission; the provider has not confirmed it yet.
- **Two grey checks** ("Delivered to the agent"): the transport confirmed it. Not yet read.
- **Two green checks** ("Read by the agent"): the agent confirmed reading it. It does not mean the work already follows it.
- **Cancelled before delivery**: you stopped the mission while it was still queued.
- **Delivery not confirmed**: the process stopped or the confirmation was lost. The message may have arrived; Specrails keeps it with its attachments and never resends it on its own.

A reconnection recovers queued messages and the answer in progress. If sending fails, the draft stays; retrying the same send keeps its id, so a message the server already took is not duplicated. Receipts only move forward (sent, delivered, read): an old event never turns a green check grey.

## Limits

A message does not undo an action the model already started, nor stop its reasoning at once. A green check needs the agent to confirm with `specrails_mission(action:'acknowledge_inputs', inputIds:[…])`; later output from the model does not count as reading. A message that arrives after the turn ended goes in as a normal next message.

A message does not change the provider, the pinned project or the permissions of the running process. References to Specs, files and repositories keep their identity. Text attachments are read as context. Codex receives images through its own file input; Claude receives image blocks; other transports get MCP images.

## How it is built

- `agent_inputs` (in the app database) holds every message with an idempotent id per conversation, its metadata, state and receipt. Delivering a message and writing its user row happen together. Cancelled or interrupted messages are left out when the provider's history is rebuilt.
- Each turn has one delivery channel. Native transports keep the process's permissions, folder and MCP configuration.
- For transports that deliver over MCP, the bridge is bound to one turn's capability and credentials; the agent confirms with `specrails_mission(acknowledge_updates)`. Calls from outside or from another mission cannot reach this queue. When a turn ends its capability is revoked, so a late call from an earlier process cannot take messages meant for the next one.
- A native read receipt is checked against the messages delivered in that same turn; it cannot mark queued messages, another mission's or an earlier turn's.

## Protocol references

- [Claude CLI reference](https://code.claude.com/docs/en/cli-reference) (stream-json and replayed user messages).
- [Codex app-server](https://learn.chatgpt.com/docs/app-server).
