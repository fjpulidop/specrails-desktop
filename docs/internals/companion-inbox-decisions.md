# Companion inbox decisions

The paired companion reads and decides the [Needs-you inbox](../../server/modules/inbox/README.md) as a remote. It
adds no authentication mechanism: it rides the Mobile Gateway (per-device bearer token bound to the current
certificate fingerprint, per-device project grant) over the same WebRTC RPC and WebSocket bridge as the rest of the
companion.

The phone reads the inbox through MCP (`POST /v1/mcp/specrails_inbox`: `list`, `open`, `snooze`, `done`), the same
surface an MCP client gets, with its offers, permission tiers and confirmations. It never calls `act`, which
re-dispatches an offer in process past the phone's allow-list: it runs each offer's own `call` instead, which goes
through that list like any other call.

Code: [mobile-inbox.ts](../../server/mobile/mobile-inbox.ts) (the Snooze / Done record, shared by
`specrails_inbox` and `specrails_overview`), [mobile-mcp.ts](../../server/mobile/mobile-mcp.ts) (which MCP actions the
phone may call), [mobile-ws.ts](../../server/mobile/mobile-ws.ts) (the `inbox.changed` nudge), tests in
[mobile-inbox.test.ts](../../server/mobile/mobile-inbox.test.ts),
[server/mcp/v2/tools/inbox.test.ts](../../server/mcp/v2/tools/inbox.test.ts) and
[server/mobile/mobile-mcp.test.ts](../../server/mobile/mobile-mcp.test.ts).

## What an item is

The inbox is fed by Specs, read through the harness's own records and read models:

| Kind | What waits | Item action |
| --- | --- | --- |
| `stopped` | A Spec a rule stopped on a rail (with the rule and the reason), or a delivery the person took back | `open-spec` |
| `amendment` | The agent asked to change a criterion and waits for the answer | `open-spec` |
| `intent` | An Intent, or a plan of several, that waits for the person's yes or for an answer only they can give (`intent.asks`) | `open-spec`, a plan `open-chain` |
| `delivery` | Everything passes and publishing waits for the person's word, or the reviews ran out and only findings block | `open-spec` |
| `chain` | A chain Specrails held (with its reason), or one a stopped Spec holds with others behind it | `open-chain` |
| `limit` | A spend limit of the project or the app is reached, with what waits behind it | `raise-limit` |
| `jira` | A write to Jira that failed for good | `retry-jira` |
| `mission` | A mission that stopped waiting for its provider's network | `open-mission` |
| `engine` | What only the person can put right for the Specs that wait for an engine, or for git: signing in, or one that does not open (`engine`: which, why, and what to type) | `retry-engine` |

`specrails_inbox(open)` returns the item with its decision state: the offers are the Spec's own
`specrails_specs(record)` calls (agree to an Intent, answer what it asks, build again alone or live, accept or reject
an amendment, deliver, launch or dissolve a chain), `specrails_insights(limits, limits_set)` for a limit and `specrails_missions(network_wait)` for a mission.
An item that another of the person's computers is building offers only `specrails_projects(profiles)` with `take_over`.
The phone runs the offer's `call`; the harness's rules apply there again, and a tier that is off in Settings ▸ MCP
refuses it.

## Agreeing from the phone

The phone agrees with the card in front of it, never from the list. `agree` carries the version it shows (`seen`,
`summary.intent.version`) and is confirmed like any other call that asks: the preview binds that same version, so a card
that changed meanwhile is refused (`backendCode: changed-since`), and `error.needs` says what has to be decided first
(`to-decide`). While the Intent is read, the answer and `state` say `kept`: the computer holds the yes and goes on by
itself. The page of a sketch (`op: sketch`) reaches the phone as it was drawn, because the scrubber of paths would break
it; its note is scrubbed like everything else.

## Snooze and Done

`specrails_inbox(snooze)` hides an item until `until` (at most 30 days); `specrails_inbox(done)` hides it while its
`version` is unchanged. The record is app-wide (`desktop_settings.inbox_dismissals`, `server/mobile/mobile-inbox.ts`)
and shared by every remote surface. `specrails_inbox(list)` hides dismissed items; `options.includeDismissed` lists
them too. The desktop inbox keeps its own per-viewer dismissals.

## Not exposed

Permanent deletes, app-wide settings, terminals, `inbox(act)` and what is decided about cloud profiles (accounts,
computers, the recovery code, what goes in or out of one) are not reachable from the phone: MCP actions off
`MOBILE_MCP_ACTIONS` answer `403 action_not_allowed_for_companion`, and every `/v1` path off the gateway allow-list
answers `404`. Tests assert both (`mobile-mcp.test.ts`, `mobile-router.test.ts`).

## Isolation and failure

Every call is addressed to one project (by `project`, `filter.project` or a project-scoped ref); the device's
project grant gates it. A device limited to some projects lists only their items, and a call that names another
project, a Home mission or no project at all is refused before it runs. A repeated tap is answered by the harness's
own state: an offer that is no longer legal is refused with the reason.
