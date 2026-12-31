# Jira integration

A project can keep its specs in a Jira project (Cloud or Data Center). Each project connects to its own Jira project; the connection can be paused and resumed without losing its settings. The code is in `server/jira/` and `server/jira-router.ts`; the UI is in `client/src/features/integrations/components/jira/`.

## How it works

- **Jira is the system of record; the local spec store is the cache.** Desktop polls Jira every 60 seconds (with a 2-minute overlap) and writes the issues into the project's `local-tickets.json`, which the board reads.
- **Every write to Jira goes through a durable outbox** in the project's database: the local change and its outbox row are written in one transaction, so a crash or a lost connection cannot drop a transition or a comment. The outbox drains every 10 seconds and right after a change. Each operation has an idempotency key, so the same move told twice is sent once.
- **Created issues carry an invisible property** (`sh.specrails.created-from`), so a retry finds an issue whose creation answer was lost instead of creating a second one.
- The API token is encrypted at rest (AES-256-GCM) with a per-install key in `~/.specrails/jira-secret.key`; it is never returned to the browser.

## Jira follows the Spec

When a Spec changes state, Desktop moves its linked issue (`onSpecMoved` in `jira-sync-manager.ts`, called from `server/spec-state-effects.ts`):

| Spec moves to | Jira |
|---|---|
| Saved, from an Intent, with no linked issue | The Spec becomes a new issue in the Jira project |
| Saved (again) | Transition to the To Do status |
| Building (live or on a rail) | Transition to In Progress |
| Delivered | A comment with the pull request, then transition to the review status |
| Closed | A comment, then transition to Done |
| Discarded | Transition to the configured discard status, or back to To Do when none is set |
| Intent, Stopped | Nothing |

Editing a Jira-backed spec's title, description, labels or priority sends an update; the status is never written by an edit. Statuses are matched by Jira's status category (To Do, In Progress, Done) unless the connection maps a Specrails state to a named status. A transition the workflow does not allow is reported, not forced.

On the board, a Jira-backed spec offers **Move to `<status>`** instead of Delete, and a separate discard flow that moves the issue to the discard status rather than deleting it. Filters for epic, sprint and Jira status appear on Jira-linked projects.

In a [cloud profile](internals/api-reference.md#cloud-profiles-apicloud), a Spec that another computer of the person is building stays out of it here: its card takes nothing from Jira, and its issue is not moved from this computer (`409 built-elsewhere`). What the person had written and was still to be sent waits. When that computer is done, the next poll asks for the issues that changed meanwhile.

## Setting it up

**Integrations → Jira** opens a four-step wizard: the Jira URL, account email (Cloud) and API token, with a connection test; the Jira project; an optional status mapping; review and connect. The connected card shows the sync state and the outbox, where a failed operation can be retried.

## API and events

Routes under `/api/projects/:projectId/jira/`: `connection` (read, change, delete), `test`, `discover-projects`, `discover-statuses`, `connect`, `statuses`, `resume`, `sync`, `outbox` and `outbox/:id/retry`, `specs` (create), `specs/:localId/move-to-status`, `specs/:localId/discard`, `specs/:localId/details`, `links`.

Project WebSocket events: `jira.synced`, `jira.sync_error`, `jira.auth_expired`, `jira.outbox_changed`, `jira.degraded`. A failed sync also shows in the inbox. MCP: `specrails_integrations` (Jira actions).

## Turning it off

`SPECRAILS_JIRA_SECTION=false` answers 404 on the routes and skips all sync; `VITE_FEATURE_JIRA=false` hides the UI. Until a project connects, the integration does nothing.

## Not supported

- Incoming Jira webhooks: the server listens on `127.0.0.1` only, so changes arrive by polling.
- OAuth sign-in: connections use an API token or personal access token.
