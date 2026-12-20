# Tell other tools with webhooks

A webhook sends a message to another tool, such as a team chat or your CI, when a Spec moves. Set them up in **Settings ▸ Webhooks**.

## Add one

1. Enter the **Webhook URL**.
2. Choose the events: **Spec started** (it is being built, live or alone), **Spec delivered**, **Spec stopped**, **Spec closed** and **Spec discarded**.
3. Optionally add a signing secret. Each request is then signed in the `X-Specrails-Signature` header, so the receiver can check that it comes from your Specrails.
4. Choose **Add webhook**, then **Send test ping** to try it.

**Disable** pauses a webhook without removing it.

## What it carries

Each message names the event and the Spec: its number and title, the state it left and the one it reached, whether it is built live or alone, the rule that stopped it, and its pull request once delivered. It never carries the Spec's text, your code or your conversations. Requests leave from your computer, so the address must be reachable from it.
