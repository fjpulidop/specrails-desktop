# Companion inbox decisions

BB3 turns the paired companion from a monitor into a decision remote for the
[Needs-you inbox](../../server/modules/inbox/README.md). It adds no authentication
mechanism: it rides the Mobile Gateway (per-device bearer token bound to the current
certificate fingerprint, per-device project grant) over the same WebRTC RPC and
WebSocket bridge as the rest of the companion.

The phone reads and decides the inbox through MCP v2 (`POST /v1/mcp/specrails_inbox`:
`list`, `open`, `answer`, `approve`, `reject`, `snooze`, `done`), the same surface an MCP
client gets, with its offers, permission tiers and confirmations. The former `/v1/inbox*`
REST routes are gone.

Code: [mobile-inbox.ts](../../server/mobile/mobile-inbox.ts) (the pure action policy and the
Snooze / Done record, shared by MCP `specrails_inbox` and `specrails_overview`),
[mobile-mcp.ts](../../server/mobile/mobile-mcp.ts) (which MCP actions the phone may call),
[mobile-ws.ts](../../server/mobile/mobile-ws.ts) (the `inbox.changed` nudge), tests in
[mobile-inbox.test.ts](../../server/mobile/mobile-inbox.test.ts) and
[server/mcp/v2/tools/inbox.test.ts](../../server/mcp/v2/tools/inbox.test.ts). See the
[API reference](api-reference.md#companion-inbox-decisions-paired-devices-only).

## Safe actions

| Action | Offered when | Same use case as Desktop | Tier |
| --- | --- | --- | --- |
| Answer | `question` item (run paused for a human decision) | run "Answer" (`resume` with an answer, pinned to the pending question) | `write` |
| Resume | `resume-run` item (budget paused, interrupted), or a failed / blocked run whose primary remedy is `resume`; a run paused at its per-run cap takes Continue (`runCap: ignore`) or Raise (`runCapUsd`) | run card Resume | `ai-spawn` |
| Retry | failed / blocked item whose first remedy a phone can act on (not `open-logs` / `edit-spec`) is `retry`, with a known rail | the recovery cockpit's relaunch (`/rails/:n/relaunch`) | `ai-spawn` |
| Create draft PR | delivery `on_review` | PR decision `create-pr` | `destructive` |

The server computes the offered actions per item (`companionTargetsFor`, surfaced as MCP
offers and next calls) so the phone never shows what Desktop would refuse; a tier that is off
in Settings ▸ MCP refuses the action.

## Snooze and Done

`specrails_inbox(snooze)` hides an item until `until` (at most 30 days); `specrails_inbox(done)` hides
it while its `version` is unchanged. The record is app-wide (`desktop_settings.inbox_dismissals`,
`server/mobile/mobile-inbox.ts`) and shared by every remote surface. `specrails_inbox(list)` hides
dismissed items; `options.includeDismissed` lists them too. The desktop inbox keeps its own
per-viewer dismissals.

## Not exposed

Merge, Discard, Publish, force-push, settings, delete, raising a spend cap and Jira retry are
not reachable from the phone: MCP actions off `MOBILE_MCP_ACTIONS` answer
`403 action_not_allowed_for_companion`, and every `/v1` path off the gateway allow-list answers
`404`. Tests assert both (`mobile-mcp.test.ts`, `mobile-router.test.ts`).

**Discard is deliberately excluded.** Desktop's Discard closes the PR, releases the worktree and
deletes the owned branches. It has no undo and no soft state, so it cannot honour "undoable from the
phone". Adding it requires a server-side grace window in the delivery decision first.

## Isolation and failure

Every action is addressed to one project; the device's project grant gates it, and Desktop
re-checks that the run / delivery belongs to that project. A device limited to some projects
lists only their items. Retry and Create PR rely on the desktop's own stale-source and
`expectedDecision` checks, so a repeated tap is rejected rather than duplicated.
