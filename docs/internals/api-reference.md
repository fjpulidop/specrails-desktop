# API reference

The HTTP and WebSocket surface of the local server. It binds to `127.0.0.1`
only; the default port is `4200` (`--port <n>` overrides it). The desktop
window, the CLI and the Companion gateway all talk to it. You normally never
call it yourself. There is no cloud API.

This page is a catalogue: one line per route. The routers are the source of
truth: `server/*-router*.ts`, `server/project-router-*.ts`, the
`adapters/http.ts` of each module under `server/modules/`,
`server/modules/missions/runtime/agent-chat-router.ts`,
`server/modules/code/runtime/code-explorer-router.ts`, `server/jira-router.ts`
and `server/mobile/*`. Mounts are in `server/index.ts`.

Endpoints that take a provider accept `claude`, `codex`, `gemini` or `kimi`
(adapters under `server/providers/`).

## Authentication

The app token is created on first run and stored in `~/.specrails/desktop.token`
(mode `0600`). Every `/api/*` route needs it, except `/api/health`,
`/api/token` and `/api/docs/*`, which are mounted before the auth middleware
(the last two only answer loopback peers).

```http
Authorization: Bearer <token>
X-Desktop-Token: <token>
```

The browser client reads it from `GET /api/token`, which answers only the app's
own pages ([configuration](configuration.md#authentication)). A WebSocket sends it as
`Authorization: Bearer <token>` or as the subprotocol `desktop-token.<token>`.

The app also calls its own routes: for MCP, a phone or the agent of a mission.
Those calls carry `X-Specrails-Caller`, which says who is behind them and is
signed with a key that each process makes and keeps in memory
([caller.ts](../../server/caller.ts)). Without it the caller is the window; one
that this process did not sign is refused (`403 wrong_caller`). A client never
sends it.

`/api/mcp` takes the separate, scoped MCP token (`~/.specrails/mcp.token`), never
the app token. `/api/host/shutdown` takes a host-only token
(`X-Specrails-Host-Token`) that the desktop shell passes at start.

## Versioning and deprecation policy

Every `/api` response carries:

```http
X-Specrails-Api-Version: 1
```

The constant is `API_VERSION` in `server/api-version.ts`. `GET /api/health` and
`GET /api/meta` also return it.

1. Additive changes keep the version. Clients ignore fields they do not know.
2. The version is bumped only on a breaking change: a removed or renamed route
   or field, a changed type or meaning, stricter validation, or a changed
   WebSocket event. The commit is `feat!`/`fix!` with a `BREAKING CHANGE:` footer.
3. Deprecate before removing: the route keeps working, the ledger below and the
   **Deprecations** heading of `CHANGELOG.md` record it
   (see [CONTRIBUTING](../../CONTRIBUTING.md)).
4. Keep a deprecated route or field for at least two minor releases.

| Route or field | Deprecated in | Earliest removal | Replacement |
|---|---|---|---|
| — | — | — | No deprecations yet |

## Top-level mounts

| Prefix | Auth | What |
|---|---|---|
| `GET /api/health` | none | `{ status, version, apiVersion, uptime, projects, projectsWarming, mode }` |
| `GET /api/token` | none, loopback | `{ token }` for the local client |
| `/api/docs` | none, loopback | The in-app user guide (`docs/guide/<lang>/…`), without its `cloud` section while cloud profiles are off |
| `/api/mcp` | MCP token, loopback | MCP streamable HTTP transport |
| `/api/host` | host token, loopback | `POST /shutdown` from the desktop shell |
| `/api/diagnostics` | app token | Problem reports, crash notices, event-loop stalls |
| `/api/mobile` | app token, loopback | Companion gateway admin |
| `/api/mcp-admin` | app token, loopback | Settings ▸ MCP |
| `/api/global-plugins` | app token | App-wide plugins |
| `/api/agent` | app token | Missions (agent chat) and Core session hosts |
| `/api` | app token | App-wide routes below |
| `/api/projects/:projectId` | app token | Project-scoped routes below |
| `/_specrails/headroom` | loopback | Relay to the Headroom plugin's proxy |
| `/tapflow-window/:ticket` | single-use ticket, loopback | Opens a Tapflow device window |
| `POST /hooks/events` | none | Old hook endpoint; answers `410 Gone` |

Unknown `/api` and `/hooks` paths answer `404` JSON.

## App-wide routes (`/api`)

### Projects and repositories

| Method | Path | What |
|---|---|---|
| GET | `/projects` | Registered projects |
| PUT | `/projects/order` | `{ ids }`: the person's order of projects |
| POST | `/projects` | Register a project by path (with optional extra repositories). `quiet: true`: no window goes to it (`quiet` in `desktop.project_added`) |
| DELETE | `/projects/:id` | Unregister a project (its folders are kept) |
| GET | `/projects/:projectId/repositories` | Repositories of a project |
| POST | `/projects/:projectId/repositories` | Add a repository |
| PATCH | `/projects/:projectId/repositories/:repositoryId` | Change a repository |
| DELETE | `/projects/:projectId/repositories/:repositoryId` | Remove a repository from the project |
| POST | `/repositories/clone` | Clone a repository into a folder |
| POST | `/repositories/create` | Create a new local Git repository (README, first commit) |
| GET | `/resolve?path=` | The project registered at exactly that path |
| GET/POST/DELETE | `/onboarding/sample` | The sample project: state, create, remove (`?deleteFolder=1`) |

### App state, versions and updates

| Method | Path | What |
|---|---|---|
| GET | `/state` | Projects and today's totals |
| GET | `/meta` | `{ apiVersion, appVersion, coreVersion, contractSchemaVersion, channel, updateManifestUrl }` |
| GET | `/core-update/status` | Core in use, available update, auto-update state |
| POST | `/core-update/check` | Check for a Core update now |
| POST | `/core-update/update` | Install the Core update |
| GET | `/desktop-updates/status` | App update state |
| POST | `/desktop-updates/check` / `apply` / `report` | Check, install, report an update result |
| GET | `/power` | What keeps the machine awake now |
| GET | `/resources` | CPU and memory of everything the server started |
| GET | `/resources/ports` | Listening ports of processes Specrails started |
| POST | `/resources/devices/:deviceId/shutdown` | Shut down a simulator or emulator Specrails started |

### Providers

| Method | Path | What |
|---|---|---|
| GET | `/providers/detected` | Installed provider CLIs |
| GET | `/available-providers` | Providers a project can use |
| GET | `/setup-prerequisites` | Tool checks (`node`, `git`, `gh`, provider CLIs); `?refresh=1` probes again |
| GET | `/cli-status` | Detected provider CLI and version |
| GET/PUT | `/runtime-providers` | Provider connections (local OpenAI-compatible engines included) |
| POST | `/runtime-providers/test` | Test a connection |
| GET | `/provider-quota` | Last known usage-limit state per provider |
| GET | `/subscription-usage` | Signed-in Claude/Codex account allowance |
| POST | `/subscription-usage/refresh` | Read it again |

### Settings

| Method | Path | What |
|---|---|---|
| GET/PUT | `/settings` | App settings |
| GET/PATCH | `/budget` | App-wide spending limits, and today's spending. `onlyThisComputer`: a project is shared, and what the other computers spend does not count towards them; `elsewhereToday`: what was spent today and is not in the ledgers of this computer (`hereBefore`: the part of it that this same computer spent, before a project was added again) |
| GET | `/budget/caps` | Every app-wide limit with what has been spent against it (`onlyThisComputer` as in `/budget`) |
| GET/PATCH | `/theme` | Theme |
| GET/PATCH | `/language` | Interface language |
| GET/PATCH | `/terminal-settings` | Terminal defaults |
| GET/PATCH | `/code-explorer-settings` | Summary language and monthly limit of file summaries |
| GET | `/provider-models` | Each provider's models, default model and reasoning efforts (the MCP's `specrails_providers(models)`) |
| GET/PATCH | `/external-mcp` | MCP servers missions may use |
| GET/PATCH | `/mission-connectors` | Connectors and user MCP servers per provider, on or off in missions |
| POST | `/mission-connectors/measure` | Measure each user server's tool size |
| GET/PATCH | `/attention-prefs` | Notifications: categories, sound, dock badge, muted projects |
| GET/PATCH | `/interface` | Interface level and first-use reveals |
| GET/PATCH | `/user-environment` | How the person's own Claude Code / Codex setup is carried into sessions |
| GET | `/analytics?period=&from=&to=` | Spending across projects, of this computer. `elsewhere`, only when the person's other computers spent something: its totals, `today`, `computers`, `byDay`, `byCategory`, `byProject`. What this app still counts of a project that was added again (the missions it had) is not repeated there |

### Webhooks

| Method | Path | What |
|---|---|---|
| GET | `/webhooks` | Webhooks (secrets never returned; `hasSecret`) |
| POST | `/webhooks` | Add one: URL, events, optional secret and project. URLs that resolve to private hosts are refused |
| PATCH | `/webhooks/:id` | Change one |
| DELETE | `/webhooks/:id` | Remove one |
| POST | `/webhooks/:id/test` | Send a test ping |

Events: `spec.started`, `spec.delivered`, `spec.stopped`, `spec.closed`,
`spec.discarded` (`WEBHOOK_EVENTS` in `server/desktop-db.ts`). They fire when a
Spec moves state, from any surface (`server/spec-state-effects.ts`);
`spec.stopped` also when the person takes back a build that had started. The
payload has the Spec id, title, `from`, `to`, the mode, the stop rule and the
pull request URL when there is one; never the Spec's text or code. Webhooks
saved with the old `job.*` names are read as their `spec.*` equivalents.

### Inbox, execution slots, continuity

| Method | Path | What |
|---|---|---|
| GET | `/inbox` | What waits for the person across projects. Kinds: `stopped`, `amendment`, `intent` (its card, or a plan's, waits for their word), `start` (they agreed to have it built and it could not start), `delivery`, `chain`, `finished` (a plan that ended with something it delivered still to be merged, once for all of it), `abandoned` (nobody builds it any more: its computer left the account), `limit`, `jira`, `mission` |
| GET | `/execution-slots` | Core execution slots: classes, holders, queue |
| POST | `/execution-slots/release` | `{ mode: 'stale' }` or `{ mode: 'force', class, slot, pid }`, with `confirmed: true` |
| GET | `/continuity/resume-offers` | Mission turns a previous server process left interrupted |
| POST | `/continuity/resume-offers/settle` | The person resumed or dismissed them |
| POST | `/continuity/shutdown-intent` | `{ trigger: 'update' }` just before an update restart |
| GET | `/continuity/active-work` | Work in flight (used before installing an update) |

### Diagnostics (`/api/diagnostics`)

| Method | Path | What |
|---|---|---|
| POST | `/report` | Build a local problem report (redacted ZIP) |
| GET | `/report/:id/zip` | Download it |
| GET | `/crashes` | Server crashes not yet explained to the person |
| POST | `/crashes/ack` | Mark them seen |
| GET | `/stalls` | Recent event-loop stalls |

### MCP admin (`/api/mcp-admin`)

| Method | Path | What |
|---|---|---|
| GET | `/status` | Server state, clients, tiers |
| PATCH | `/preferences` | MCP preferences |
| GET/POST | `/connect` | Show or run the connection of Claude Code or Codex |
| GET | `/doctor` | Diagnose the connection |
| POST | `/enable` / `/disable` | Turn MCP on or off |
| PATCH | `/tiers` | Permission tiers |
| GET `/token`, POST `/regenerate-token` | | The scoped MCP token |
| GET | `/config` | Client configuration snippet |

### Companion gateway admin (`/api/mobile`)

| Method | Path | What |
|---|---|---|
| GET | `/status` | Gateway state |
| POST | `/enable` / `/disable` | Start or stop the gateway |
| GET | `/devices` | Paired devices |
| PATCH/DELETE | `/devices/:id` | Change or revoke a device |
| POST | `/cert/rotate` | New TLS identity (unpairs every device) |
| GET | `/pair-code` | Current pairing code |
| POST | `/pair-code/start` / `approve` / `cancel` | Pairing by short code |
| POST | `/webrtc/offer` / `answer` | WebRTC signalling |

The gateway is a separate HTTPS listener. A paired device reaches only the
`/v1` allow-list (`MOBILE_ALLOWLIST` in `server/mobile/mobile-router.ts`):
`POST /v1/mcp/:tool` (MCP v2 in process, each action checked against its tier; a phone that reads the cloud makes the same calls in an order, see the [cloud-profiles module](../../server/modules/cloud-profiles/README.md)),
`GET /v1/capabilities` and `GET /v1/projects/:pid/missions/:cid/attachments/:aid`.
Anything else answers `404`.

### Cloud profiles (`/api/cloud`)

Every answer carries `cloud`, the whole view (`CloudView` in
`server/modules/cloud-profiles/domain/contract.ts`); a refusal is `{ error, detail, details? }` with a word of
`CloudErrorCode` (`details`: the computer it is about), never `401`. `429 slow_down`: the cloud asked to be left alone for a while and nothing was done; try again in a moment (`/takeover`, and starting or delivering a Spec: `409 cloud-slow-down`). With the feature off every route but `GET /` answers `404`.
Each route names who may ask for it ([the list](cloud-profiles-security.md#what-holds-it)); the others get `403 person-only`, with
where it is done in `detail`. **Here** in a row: only this computer's window or the person's own MCP client on it, never a phone, an
agent or an order.

| Method | Path | What |
|---|---|---|
| GET | `/` | Session, computers, the ones that left (`left`, known without a connection), profiles, projects, who builds what, conflicts |
| POST | `/sync` | Bring and publish everything now |
| PUT | `/active` | Which profile the project list shows |
| POST | `/sign-in` | Here: `{ url }` to open in the browser |
| GET | `/callback` | Where the browser comes back (loopback only, no bearer) |
| POST | `/sign-out` | Here: `{ force? }` |
| DELETE | `/account` | Here, when `cloud.account.canDelete`: the whole account of the cloud, for every computer and phone, for good. `{ account, without? }`: the GitHub name, typed by the person (`name_differs`), and the names of what they know that will not be on this computer. What the others published is brought first; `409 not_all_here` has in `details` what would still be missing (an empty name: a profile that does not open here), and nothing is deleted. `409`: `offline`, `opening` (a profile or a project is being opened), `account_unsupported`, `maybe_deleted` (it was asked for and no answer came: `session` says it as soon as it is known) |
| POST | `/approvers/:id/confirm` | Here, on the new computer: `{ letters }` the other one shows |
| POST | `/computers/:id/approve` | Here, on the one that lets it in: `{ letters }`. `too_many_phones`: the account has as many as it may |
| POST | `/computers/:id/compare` | Here: `{ letters }` of one that is in already and that another computer or phone let in (`computers[].compare`). Until then neither gives the other new keys, nor does what is asked from it |
| PUT | `/computers/:id/orders` | `{ accept }`: whether this computer does what is asked from that computer or phone. Only from this computer's window, not even its MCP. `409 not_compared` until its letters were compared here |
| PUT | `/computers/:id/notices` | Here: `{ send }`, whether this computer tells that phone things while its app is closed. The phone turns them on for itself, in its app. How it stands is `computers[].notices` (`on`: the phone takes them from here; `sends`: this switch; `last`). `not_found` for one that is not a phone of the account, `409 not_compared` until its letters were compared here |
| POST | `/computers/:id/notices/test` | Here: sends that phone one now and answers `{ how }`: `taken`, `gone`, `refused`, `unreachable` or `no_pass`. `409 notices_off`: the phone takes none from here, or the switch is off. `429 slow_down`: that phone was sent another less than ten seconds ago |
| PATCH/DELETE | `/computers/:id` | Rename a computer or a phone, or (here) remove it. Removing takes back what this computer accepted from it, changes the keys of the profiles and retires the recovery code, where the cloud can (`cloud.keys` is there). `only_key_there`: it is the only one that opens some profile |
| POST | `/keys` | Here: other keys for every profile that this computer opens. `keys_unsupported`, `keys_busy` (others kept writing) |
| POST | `/profiles/:id/keys` | Here: the same for one profile that waits for keys this computer was not given (`waiting_key`), from the ones it has |
| POST | `/profiles/:id/go-on` | Here: go on without what was written with earlier keys and never got to this computer (`waiting_seal`) |
| POST | `/profiles/:id/write-over` | Here: what this computer has takes the place of what does not open (`sync.unopened`) |
| POST | `/recovery` | Here: a new recovery code; the same one again until it is kept |
| POST | `/recovery/kept` | Here: the person has `{ code }`: from then on there is a recovery code, and it is not given again |
| POST | `/recovery/use` | Here: let this computer in with `{ code }` |
| POST | `/profiles` | Create a profile |
| PATCH/DELETE | `/profiles/:id` | Rename it, or (here) delete it: its projects stay on each computer |
| POST | `/profiles/:id/open/plan` | `{ folder }` → `{ plan }`: what opening it whole would do with each project (`link`, `clone`, `manual`; `candidates`: projects here of the same repository that may be it, for the person to say). Nothing is done |
| POST | `/profiles/:id/open` | `{ folder }`: open here every project of the profile, one after another. Answers at once; `cloud.opening` says how it goes, and asked again it goes on with what is left (`opening`: another profile is being opened) |
| POST | `/profiles/:id/open/close` | Stop after the one it is with, or forget a list that ended |
| GET | `/profiles/:id/missing` | `{ missing }`: programs, agents, names of variables without a value and repositories that this computer lacks for its open projects. `?again=1` looks again |
| POST | `/projects` | Put a project of this computer in a profile; what could not go up yet is in the profile's `sync` |
| POST | `/projects/:id/open` | Open one here: `{ projectId }`, `{ path }` or `{ destination }` |
| POST | `/projects/:id/leave` | Local again on this computer only |
| DELETE | `/projects/:id` | Here: out of the cloud for every computer; each keeps its copy |
| POST | `/conflicts/:id` | `{ keep: 'in-force' | 'other' }`; one that can only be read (`canChoose: false`) takes `in-force`, which closes it (`other`: `cannot_choose`). Also with nobody signed in |
| POST | `/takeover` | `{ projectId, item: { spec } | { chain } }`: build here what another computer was building, or what is under way and nobody has. Its mission comes too when it can. For a Spec whose whole chain would come with it: 409 `more_comes` with `comes: [{ spec, title, chain: { id, name } }]`, and nothing is taken; ask for the chain |
| POST | `/orders` | Here: ask another computer for something, `{ to, projectId, item: "spec/7" \| "chain/K1" \| "mission/<id>", kind, … }` (`OrderRequest`). Answers `{ order }` as soon as it is sent. `409`: `not_yet` (this cloud does not carry orders), `not_compared`, `earlier_version` (that computer says nothing of itself, as one with a Specrails from before orders), `nothing_asked` (it changed meanwhile), `too_many_orders` |
| GET | `/orders` | `{ orders, next }`, sent and received, newest first. `?before=` is the `next` of the page before; `?size=` from 1 to 100 |
| GET | `/orders/:id` | `{ order }`: its `state` (`sending`, `waiting`, `running`, `done`, `refused`, `failed`, `unknown`, `expired`, `cancelled`), `code` with why, and `comes` with each Spec that would come (`more_comes`) |
| POST | `/orders/:id/cancel` | Here: take it back while it waits. The answer has the state it ended with: it may have been too late |
| GET | `/missions/:id/asks` | Of a mission that another computer has: `{ asks, last }`, what its agent asks and the last message known here, which an answer and a message name |
| POST | `/missions/start` | A mission that begins on another computer. Body `{ to, projectId, text, provider?, model?, effort? }`. It waits until that computer answers, two minutes at most: `{ order, mission? , said? }`, where `said` is why that computer did not do it, in its words. What it does not take in 75 seconds is not done (`order.state` is `expired`) |
| POST | `/missions/:id/send-to` | Another computer goes on with the mission. Body `{ to, projectId, confirm? }`. As above; `asks: { confirm, effect }` when that computer asks first, and the same call with that `confirm` is the yes |
| GET | `/missions/:id/continue` | What going on here with that mission would bring besides it: `{ comes: [{ spec, title, chain?: { id, name } }] }`, the Specs that the other computer is building in it, each with its chain when the whole of it comes. Needs no connection |
| POST | `/missions/:id/continue` | Go on here with a mission that another computer has; already here, nothing to do. Body `{ told?: [{ spec, chain?: "K1" }] }`: what the person was told that comes with it. When something else does, nothing more is taken: `409 more_comes`, with all of it in `comes` (as in the row above) and the name of the computer that has it in `details`. Without `told`, whatever comes is something else. Another one got there first: `409 mission-elsewhere` with its name in `details` |

### Plugins (`/api/global-plugins`)

| Method | Path | What |
|---|---|---|
| GET | `/` | App-wide plugins and their state |
| GET | `/headroom`, `/headroom/diagnostics` | Headroom state |
| POST | `/headroom/install` / `activate` / `deactivate` / `uninstall` / `port` | Manage Headroom |
| GET | `/tapflow` | Tapflow state |
| POST | `/tapflow/install` / `activate` / `deactivate` / `uninstall` | Manage Tapflow |
| POST | `/tapflow/device-window`, `/tapflow/device-window/release` | Open or release a device window |

### Missions (`/api/agent`)

A conversation carries `elsewhere: { computerId, name, workingSince?, gone?, coming? }` while another computer of the person has it
(see [cloud profiles](#cloud-profiles-apicloud)); with `gone` that computer is not being seen, and `workingSince` is only what it said last. Everything that would say something in it or change how its agent works then answers
`409 { error: 'mission-elsewhere', code, detail, details: [computer], coming? }`: every route below that is not a GET, except
its title and star, archive, unarchive, branch, trash and restore.

| Method | Path | What |
|---|---|---|
| GET | `/models` | Models per provider |
| GET | `/favorites` | Favorite missions |
| GET | `/conversations` | Missions |
| POST | `/conversations` | New mission |
| GET/PATCH/DELETE | `/conversations/:id` | Read, change (title, provider, model, project…), move to trash |
| POST | `/conversations/:id/restore` | Restore from trash |
| GET | `/conversations/trash` | Missions in the trash |
| POST | `/conversations/:id/archive` / `unarchive` | Archive; `409 MISSION_LIVE` while something is at work in it, here or on the computer that has it (as far as that one is seen) |
| POST | `/conversations/:id/branch` | New mission from this one (`empty` or `fork`) |
| POST | `/conversations/:id/send` | Send a message. It starts a turn; while one runs it reaches it (`deliveryMode: "steer"`) or waits for the next (`"queue"`). Without a `deliveryMode` it reaches it in a mission of a project and waits in one without; the answer says which |
| PATCH/DELETE | `/conversations/:id/queue/:queueId` | Edit or remove a queued message |
| POST | `/conversations/:id/queue/:queueId/steer` | Send a queued message into the running turn |
| POST | `/conversations/:id/abort` | Stop the turn, and what waits behind it unless `keepQueue`. With `waitMs` (45 s at most) it answers when the turn has ended, with `status`: `stopped`, `over` (it had ended before), `stopping` (not yet) or `unconfirmed` (nobody knows) |
| GET | `/conversations/:id/work/:workId` | The calls of a line of work, with their input and output; `404 work_not_here` where Core's journal of them is not |
| PATCH | `/conversations/:id/messages/:messageId/intent` | Record the person's choice on a card |
| POST | `/conversations/:id/side-questions` | "Ask about this": one answer with no tools |
| GET | `/conversations/:id/plan` | The mission's work plan |
| GET/PATCH | `/conversations/:id/plan-reminder` | Plan reminder settings of the mission |
| GET/POST | `/conversations/:id/limit-continue` | Continue at a usage-limit reset |
| GET/POST | `/conversations/:id/network-wait` | Wait for the provider's network |
| POST | `/conversations/:id/session/renew`; GET/POST `/session/renewal` | Renew the provider session |
| POST | `/conversations/:id/session/rebuild` | Replay the Core journal into the mission |
| GET | `/conversations/:id/files?q=` | `@file` search in the mission's working copy |
| GET | `/conversations/:id/subagents`, `/subagents/:subagentId/events` | Sub-agents and their events |
| POST | `/conversations/:id/subagents/stop` | Stop sub-agents |
| GET | `/conversations/:id/cost`, `/usage` | Cost and usage of the mission |
| POST | `/conversations/:id/cost/rebuild` | Rebuild cost attribution from the journal |
| GET/DELETE | `/conversations/:id/attachments[/:attachmentId]` | Attachments |
| GET | `/search` | Search missions |
| GET | `/active-turns` | Turns in flight (reconnect snapshot) |
| POST | `/conversations/:id/messages/:messageId/workspace-plan/preview` / `apply` | Workspace setup plan of a message |
| GET | `/session-hosts` | Core session hosts per scope (project or `global`) |
| POST | `/session-hosts` | Start the host of `projectId` (null: of the missions with no project) while a message to its agent is being written. Answers `202` at once |
| POST | `/session-hosts/:scope/retry` | Start a degraded host again |

## Project routes (`/api/projects/:projectId`)

A project whose database is not available answers `503`. Routes written
`[/repositories/:repositoryId]/…` also exist without that prefix, meaning the
primary repository.

### Specs

A card on the board is a ticket; its Spec is a record kept beside it in
`~/.specrails/projects/<slug>/specs/<id>/` (`server/modules/specs/`). Record
routes are the person's. Build routes are what the agent asks for while it
builds (through `specrails_mission`), except `build/start`, which is the
person's. `agree` and `undo` also take `{ words }` instead of `seen`: what the
person wrote in the mission whose agent makes the call, copied. They are looked
for there (`server/person-words.ts`), and without them it is `403 person-only`. Answers: `200` done; `404`/`409` refused with a reason
(`{ error, detail }`); `502 specrails_failure` when Specrails itself failed, with
`away: { of, why }` when neither did it: what it needed (`of`: an engine, or git) was
not there, and the same can be done later.

| Method | Path | What |
|---|---|---|
| GET | `/tickets` | Cards, with filters (`status`, `label`, `q`, `priority`, `ids`, …) |
| GET/PATCH/DELETE | `/tickets/:id` | Read, change, move to trash (a build under way stops first). A new `status` moves the Spec of the card: `cancelled` discards it, `done` closes a delivered one, any other takes a discarded one up again; the rest is refused with 409. The agent of a mission closes, discards and deletes only with `words`, all the person has just written, and what a card shows of its Spec it changes with `specrails_mission` (409 `person-only`) |
| POST | `/tickets` | Create a card |
| POST | `/tickets/bulk` | One operation on up to 200 cards. A `status` moves each Spec as `PATCH` does; one that cannot be moved so is in `skipped`, with the reason. `trash`, `merge` and a `status` that closes or discards take `words` from an agent as one card does. Cards with criteria of their own are not merged (409 `has-criteria`) |
| GET | `/tickets/trash` | Cards in the trash |
| POST | `/tickets/:id/restore` | Restore from trash |
| DELETE | `/tickets/trash/:id` | Delete for good |
| GET/DELETE | `/tickets/:ticketId/attachments[/:attachmentId]` | Attachments |
| GET | `/search/specs?q=` | Search Specs |
| POST | `/spec-intents` | Present an Intent; opens its card the first time. To its agent, once its turn may end, `notBuildable` (`no-git`, `no-commits`): it cannot be built in this project yet, and why |
| GET | `/spec-records` | Every Spec record of the project |
| GET | `/tickets/:id/record` | The Spec, its summary and rules |
| GET | `/tickets/:id/record/document` | The Spec as Markdown |
| PUT | `/tickets/:id/record/intent` | Change the Intent before it is saved: `title`, `problem`, `outcome`, `criteria` (with `shown`, how each one will be shown), `openQuestions` (with their `options`), `decisions` (with the other way, `otherwise`), `seeing`, `careful`, `later` (what comes after it, a line each), `constraints`, `outOfScope`, `repositoryIds`, `small`. Each list is the whole list; with `keep: true` only what changes is sent, and what goes is named in `drop` |
| PUT | `/tickets/:id/record/intent/item` | Change one part of it: `{ question, option \| answer \| delegated \| open, asked?, chosen? }` (`asked` the question and `chosen` the words of the option as they see them: `409 changed-since` when they are others by now), `{ decision, turn \| instead \| back }`, `{ criterion, text?, kind?, shown? }`, `{ criterion, remove }`, `{ text, kind? }` (one more criterion) or `{ small }` |
| GET | `/tickets/:id/record/sketch` | The page that shows how it will look, as text: `{ html, note?, hash }`. `404 no-sketch` |
| POST | `/tickets/:id/record/check` | A fresh reader marks what is unclear, of what nobody has read yet |
| POST | `/tickets/:id/record/auto-check` | Settle every reading for the person, up to the save (answers 202 and goes on; `record.autoCheck` has its progress) |
| POST | `/tickets/:id/record/auto-check/stop` | Stop it; what it settled stays |
| GET | `/tickets/:id/record/agree?then=&seen=` | What agreeing to it would take with it, with nothing written: `{ version, specs, took, careful, setAside, needs?, unread? }` (each Intent with its criteria and what its agent decided, the recommended answers that would be taken, what to be careful with, the marks that would be set aside, what has to be decided first). Refused as agreeing would be |
| POST | `/tickets/:id/record/agree` | The person's yes: accepted, saved and, with `then` `live` or `alone`, started (`save`: only saved). `{ then, seen, press?, decided?, engine? }`, with the `summary.intent.version` they had in front. `press`: a name for this press, the same however many times it is sent; one already known is answered with how the Spec stands, also after it was taken back. Answers the Spec with `started`, `queued`, `notStarted` (saved, but it could not start: why) or `kept` (nobody has read it yet, or it is being read; it goes on by itself when that ends, also if Specrails closes in between). `409`: `changed-since`, `not-sufficient` (a question only they can answer), `to-decide` with `needs` (nothing was done; the same again with `decided: true`) |
| POST | `/tickets/:id/record/undo` | Take back the last thing they said, while nothing is done: an Intent again, or a saved Spec when only the start was apart. A yes that is kept stops waiting; with `{ waiting: true }`, only that. Taken back already, it answers how the Spec stands. `keptIn`: where what was in its checkouts is now (branches, or folders that stay); `held`: the plan it is a step of, which waits for them to launch it again. `409 being-built` once there is work |
| POST | `/tickets/:id/record/ask-agent` | Send something of the card to the agent of its mission: `{ mark }`, or `{ text, question? \| decision? }` |
| POST | `/tickets/:id/record/define-later` | Have what comes after the Intent (`record.later`) defined too: `{ text, language? }`, what the person asks for in their own words, said as theirs in its mission. Its agent writes those lines as the next steps of a plan that begins with this Intent, which does not change. `summary.rest` says how it stands: `{ state: offered \| writing \| failed, why? }`, absent when nothing comes after it or nobody can be asked. `409`: `not-an-intent`, `changed-since` (nothing comes after it any more), `invalid-state` (its mission takes no messages here) |
| POST | `/tickets/:id/record/save` | Save the Intent as a Spec, with every criterion accepted, every question settled and no mark open |
| POST | `/tickets/:id/record/accept` | Accept the criteria |
| POST | `/tickets/:id/record/marks/:markId/dismiss` | Dismiss a reader's mark |
| POST | `/tickets/:id/record/decisions` | Record a decision: `{ text, reason, criteria?, replaces?, beforePublishing? }`, the last two as in `build/decisions` |
| POST | `/tickets/:id/record/amendments` | Amend a criterion: `{ change, criterionId?, text?, kind?, shown?, reason, replaces? }`. `replaces`: the decisions it takes the place of |
| POST | `/tickets/:id/record/amendments/:amendmentId/decide` | Accept or refuse an agent's amendment |
| POST | `/tickets/:id/record/discard` / `restore` / `close` | Discard (a build under way stops first), restore, close the Spec |
| PUT | `/tickets/:id/record/rules/:rule` | One rule of this Spec (for a rail) |
| GET | `/tickets/:id/history?limit=&after=` | What changed in the Spec, newest first: `changes`, `total`, `older` (not kept any more), `unexplained` (how it is now is of no change listed), `next` |
| GET | `/tickets/:id/history/:change?asNew=1` | What it said then (`version`), next to `now`, and what bringing it back would do: `way` (`card`, `intent`, `amendments`, `new`), `after`, `changes`, `stays`, `jira`, `expect`, and `refused` when it cannot be done |
| POST | `/tickets/:id/history/:change/bring-back` | `{ expect, asNew? }`, with the `expect` of the preview: `409 changed-since` when the Spec is not that one any more; also `being-built`, `nothing-to-bring-back`, `404 unknown-version` |
| POST | `/tickets/:id/history/:change/forget` | Erase what it said then, for good. Only the person at a computer (`person-only`) |
| DELETE | `/tickets/:id/history` | Erase the whole history, in the same way |
| GET | `/spec-rules` | The project's default rules |
| PUT | `/spec-rules/:rule` | Change a default rule |
| POST | `/tickets/:id/build/start` | Start building: `{ mode: 'live' \| 'alone', conversationId? }`. In a new mission when the one asked for, or the Spec's own, is on another computer, archived or deleted: with the same provider, model and effort when that provider can be used here. The answer's `record.conversationId` is the mission that builds it; the session of another one that built it before is closed |
| GET | `/tickets/:id/build/state` | What stands between the Spec and a delivery. `undoable: true` while what the person said last can be taken back; `kept`: `{ then, why?, again? }` when a yes of theirs waits for the reading, else `null`. `why` (`network`, `quota`, `provider`, `signin`): what reads the Intent is away, and `again` when it is tried next, by itself. `seeAt`: `{ local, network }`, only while it waits for their word to be delivered: the addresses that the apps of its mission announce, or else the last ones its agent wrote that answer. `noCommits`: `[{ id, name, hasFiles }]`, only before it is built: the repositories it would be built in where nobody has committed anything, so nothing can branch from them. `notKnown`: `["lastVerification", "candidateHash", "undelivered"]` when another computer has its work: `gaps` are then those its record tells, and one with `notKnown: true` for the rest, which only that computer knows. `lapsed`: `{ then, at, why, reason?, code?, details? }`, a yes that waited and did not go ahead; `had`: the Intent as they had it when they gave it; `record.stop.code` (`signin`, `notStarted`, `silent`, `failed`): why its agent could not work, when that is what stopped it |
| POST | `/tickets/:id/build/decisions` | The agent records what it decided: `{ decisions: [{ text, reason, criteria?, outsideSpec?, replaces?, beforePublishing? }], words? }`, or one. `replaces`: the earlier decisions it takes the place of; one of the person's needs `words`, what they wrote, copied (409 otherwise). `beforePublishing`: something only the person can give stays empty until they fill it in. Answers `{ decisions }` (`{ decision }` for one); one that is written already is not written twice |
| PUT | `/tickets/:id/build/decisions/:decision/filled-in` | `{ filledIn }`: the person says that what a decision left empty is filled in, or that it is not yet. Not for an agent |
| POST | `/tickets/:id/build/amendments` | The agent asks to amend a criterion, or several at once (`amendments`: all of them or none). With `words`, what the person wrote asking for it, copied: it is theirs, and it applies at once |
| POST | `/tickets/:id/build/proofs` | Prove criteria: `{ proofs: [{ criterionId, kind, command?, artifact?, note? }] }`, or one. The proofs run first, a command once however many criteria it shows. Answers `{ proven, refused: [{ criterionId, error, detail, details? }] }`: each stands by itself. One sent alone answers 409 when it does not pass |
| POST | `/tickets/:id/build/verify` | Verify on the host through Core |
| POST | `/tickets/:id/build/review` | Run the next independent review |
| POST | `/tickets/:id/build/review-ahead` | The agent has just written the work and is about to try it: its full review starts meanwhile, with the `proofs`, `decisions` and `left` it knows by then. Answers at once 202 `{ reading, refused }`. `reading: false` when the full review is not the one that comes next, or nothing is written yet. 409 `invalid-state` while it is being delivered |
| POST | `/tickets/:id/build/deliver` | Proofs, verification, review, then commit, push and a draft pull request. Takes `proofs` and `decisions` in the same forms, and `left` (`[{ id, reason }]`, the remarks of the review that stay as they are, and why), with what was not sent before: a proof that does not pass is kept, and runs with the next delivery unless its criterion changed. A criterion added or changed while all this runs stops it at `proofs`. Of a mission: `personSaidYes` with `words`, what the person wrote after being asked, copied: a yes counts for the work they had in front when they wrote it, so what its agent did after last telling them anything is asked again. `remarks` in the answer is what the review left that does not block (`why: 'remarks'`: it stops there once, for what takes a minute to be put right); `toFillIn`, what only the person can give and is still empty; `stillOpen`, what the reviewer says of a finding that is still open once it was put right; `refused`, the proofs that did not pass; `planLeft`, the steps of its plan the agent never said it was at; `later`, what the person left for after this Spec, when it was built with them |
| POST | `/tickets/:id/build/stop` | End a rail without a delivery, with its reason |
| POST | `/tickets/:id/build/stop-by-person` | The person stops what is being built, live or alone: its agent is interrupted, what it did stays in the checkout. Not for an agent |
| POST | `/tickets/:id/build/take-back` | Take back a delivery. 409 `foreign-pull-request` when a pull request of its record is of no repository of the project |
| GET/POST | `/tickets/:id/build/merge` | Whether what it delivered can be merged now, and merging it. `merge`: `state` (`ready`, `waiting`, `merged`, `none`), `reason`, `pullRequests`, and `branches` for a repository with no remote: `{ repositoryId, repository, branch, base, state, headSha, files, command? }`, `state` being `ready`, `merged`, `conflict`, `undelivered` (commits made after the delivery), `uncommitted`, `busy`, `gone` or `unknown`. The POST merges the pull requests at the head whose checks passed, and each branch as it was delivered; it answers `merged`, `queued` and `closed` too. 409 `not-mergeable`, with the reason in `details` |
| POST | `/tickets/:id/build/pull-request` | The person has the pull request of a delivery opened, when it could not be (`merge` then has `reason: 'not-opened'` and `unopened`: `[{ repositoryId, branch, why?, detail? }]`, `why` being `no-tool`, `signed-out` or `refused`). Nothing is pushed or delivered again; one that is open already, or was merged as delivered, is taken. Answers `{ merge }` |
| POST | `/tickets/:id/build/resolve` | The person asks its agent to put right what holds the merge back |
| GET | `/conversations/:conversationId/spec` | The Spec a mission defines or builds, the other Intents it is defining (`beside`) and the plan that went from it to another mission (`plan`); `null` when it has none |
| GET | `/conversations/:conversationId/agreements` | What the person can be saying yes to in it: `{ yes: [{ spec \| chain, title }], undo? }`, `undo` being what they agreed to last |
| GET | `/spec-rails` | Specs being built alone, the rail capacity and any limit reached. Each has its standing, the step of its plan (`step`), since when its agent works (`workingSince`), and time and spend on the computer that has it; `total` adds what the person's other computers did |
| GET | `/spec-rails/archived` | What is over on the rails, the newest first: chains and Specs built alone (`kind`), `completed` or `cancelled`, with when, how many of their Specs were completed and those Specs. A cancelled chain is listed only here |
| GET | `/spec-chains` | Chains of Specs |
| GET/PUT/DELETE | `/spec-chains/:chainId` | Read, change, remove a chain |
| POST | `/spec-chains` | Create a chain |
| POST | `/spec-chains/:chainId/auto-check` | Settle and save every Intent of the plan, one after another (answers 202 and goes on; `chain.autoCheck` has its progress) |
| POST | `/spec-chains/:chainId/auto-check/stop` | Stop it; what it saved stays |
| GET/POST | `/spec-chains/:chainId/agree` | The same as `/tickets/:id/record/agree`, for a whole plan at once: `then` is `alone` or `save`, `seen` the `intent.version` of the chain. All its Intents are saved, or none |
| POST | `/spec-chains/:chainId/undo` | The whole plan as it was, or nothing. `{ waiting: true }` and `keptIn`, as for a Spec |
| POST | `/spec-chains/:chainId/launch` / `hold` | Start or hold a chain |
| POST | `/spec-chains/:chainId/discard` | Give it up in one act: the Spec being built stops, its Specs not closed are discarded and the chain is forgotten |
| GET/POST | `/spec-chains/:chainId/merge`, POST `/spec-chains/:chainId/resolve`, POST `/spec-chains/:chainId/pull-request` | The same as for a Spec, once every Spec of the chain has finished |
| GET | `/conversations/:conversationId/plan` | The chain a mission planned, or `null` |

Long calls (`verify`, `review`, `deliver`, `proofs`) wait a bounded time (45 s,
or `waitMs`; less for a mission of a Codex whose own settings end a call sooner)
and answer "still running" when the work goes on; calling again joins it, or
gives its end when it was over in between. A delivery of a mission that ends
with nobody waiting is told to its agent.

### Spending and limits

| Method | Path | What |
|---|---|---|
| GET | `/spending` | Spending of the project (Analytics), of this computer. `elsewhere`, only when the person's other computers spent something in it, in the period or in the one before: its totals, `prev`, `computers` (empty: only before; `name` empty: not in the account any more; `here`: this one, before it was set up again), `byDay`, `byCategory`, `byProvider`, `byModel`; `costUsd` has the estimated part in it. `elsewhereLeftOut`: they did, and it cannot be told with these filters (surface, status, minimum cost, Spec) |
| GET | `/invocations` | Raw AI calls |
| GET | `/tickets/:id/spending-summary` | Spending of one Spec |
| GET | `/analytics/export?format=csv\|json&mode=summary\|raw` | Export of this computer; `summary` adds what the others spent, by computer and by day |
| GET/PATCH | `/budget` | The project's spending limits (`onlyThisComputer`, `elsewhereToday` as in the app's) |
| GET | `/budget/caps` | Every limit (project and app) with its spend and projection (`onlyThisComputer`) |
| GET | `/budget/what-if` | Re-price recorded usage as if another model had run it |

A rail stops when a limit is reached; the inbox shows it as `limit`.

### Settings, rules, environment

| Method | Path | What |
|---|---|---|
| GET/PATCH | `/settings` | Project settings |
| GET/PUT | `/agent-instructions` | Project instructions given to agents |
| GET | `/env-passthrough/status`; POST `/env-passthrough/recheck` | Environment variables passed to checkouts |
| GET | `/agent-env/status` | Agent environment status |
| GET | `/integration-branch` | The base branch work starts from |
| GET/PATCH | `/terminal-settings` | Terminal overrides of the project |
| GET | `/core/phase3-capabilities` | What the active Core supports (clarifications, trace, baseline, rules inventory) |
| GET | `/rules` | Project rules inventory |
| POST | `/rules/inventory` | Run Core's rules inventory again |
| POST | `/rules/specs` | Turn an automatable rule into a Spec |

### Git

| Method | Path | What |
|---|---|---|
| GET | `[/repositories/:repositoryId]/git` | Branch, status, ahead/behind |
| GET | `[/repositories/:repositoryId]/git/pull-requests/:number` | One pull request |
| GET | `[/repositories/:repositoryId]/git/diagnostic?action=` | Fixed read-only git/gh diagnostics |
| POST | `[/repositories/:repositoryId]/git/checkout` | Switch branch |
| POST | `/git/initial-commit`, `/repositories/:repositoryId/git/initial-commit` | The first commit of a repository that has none, with no files in it: the primary one, or the one named |

### Code explorer (`[/repositories/:repositoryId]/code`)

| Method | Path | What |
|---|---|---|
| GET | `/code/discover` | Find files or search text across repositories |
| GET | `/code/activity` | Recorded agent activity on files |
| GET | `/tree`, `/find`, `/search` | File tree, file names, text |
| GET/PUT | `/file` | Read a file; overwrite an existing text file |
| GET | `/summary` | AI file summary |
| POST | `/file/regenerate-summary` | Summarise again |
| GET `/file/story`; POST `/file/story/explain` | | How a file was built, Spec by Spec |
| GET | `/provenance`, `/diff` | Recorded changes and their diff |

`regex=true` on `/code/discover` and `/search` takes the query as a regular expression; the answer says
`regex: true` when it was read as one.

`at=build` on `/code/discover`, `/find`, `/search`, `/tree` and `GET /file` looks at the commit a build of each
repository starts from instead of the folder, which may be behind it. The answer says which one
(`at: { ref, sha }`; in `/code/discover`, one per repository). `/file` then answers one page, as with
`startLine`, and `/tree` lists every file only (400 `invalid_tree_scope`). 409 `no_build_base` when the
repository has no commit a build could start from.

### Terminals, browser, processes, resources

| Method | Path | What |
|---|---|---|
| GET/POST | `/terminals` | Terminal sessions. With `conversationId` and `shared: true`, the one that the commands of a mission share; `run` (one line) and `runId` run a command in it. The answer says `shared`: false when the command has one of its own. 400 `terminal_run_invalid` |
| PATCH/DELETE | `/terminals/:id` | Rename, close |
| POST | `/terminals/:id/stop` | Ctrl-C to the command `runId` of a shared terminal; asked again, by force. 404 `terminal_command_not_found` when it has ended |
| GET | `/terminals/:id/marks` | Shell-integration command marks |
| GET/POST | `/browser/sessions` | Embedded browser sessions |
| POST | `/browser/sessions/:id/navigate` / `capture` / `capture-breakpoints` / `element` / `clipboard` / `popup-view` | Drive a session |
| DELETE | `/browser/sessions/:id` | Close it |
| GET/POST | `/background-processes` | Processes a mission started |
| GET | `/background-processes/:pid/logs` | Their logs |
| DELETE | `/background-processes/:pid` | Stop one |
| GET | `/missions/:chatId/resources` | Resources of a mission |
| POST | `/missions/:chatId/resources/worktree-scan` | Scan its checkouts again |
| GET | `/agent-actions` | Agent actions audit (JSONL/CSV export) |

### Plugins and Jira

| Method | Path | What |
|---|---|---|
| GET | `/plugins` | Project plugins |
| GET | `/plugins/:name/preview-install` | What installing would do |
| POST | `/plugins/:name/install` / `activate` / `deactivate` / `update` | Manage a plugin |
| DELETE | `/plugins/:name` | Uninstall |
| GET | `/plugins/:name/health` | Health |
| POST | `/plugins/_prerequisites/:prereq/install`, `/plugins/_marketplace/disable` | Prerequisites, marketplace |
| GET/PATCH/DELETE | `/jira/connection` | Jira connection |
| POST | `/jira/test`, `/jira/discover-projects`, `/jira/discover-statuses`, `/jira/connect` | Set up the connection |
| GET | `/jira/statuses` | Status mapping |
| POST | `/jira/sync`, `/jira/resume` | Sync now, resume after an error |
| GET `/jira/outbox`; POST `/jira/outbox/:id/retry` | | Pending writes to Jira |
| POST | `/jira/specs` | Link or create issues |
| POST | `/jira/specs/:localId/move-to-status` / `discard` | Move a linked issue |
| GET | `/jira/specs/:localId/details`, `/jira/links` | Issue details and links |

Jira routes answer `404` when `SPECRAILS_JIRA_SECTION=false`. A linked issue
follows its Spec: its status moves when the Spec moves.

## WebSocket

| Path | What |
|---|---|
| any other path | App events |
| `/ws/terminal/:id?projectId=` | One terminal's PTY |
| `/ws/browser/:id` | One embedded browser session |

A client may send `{ type: 'subscribe', projectId }` to receive only that
project's project-scoped events. App events (`WsMessage` in `server/types.ts`
plus a few broadcast directly):

| Group | Types |
|---|---|
| Projects | `desktop.projects`, `desktop.project_added`, `desktop.project_removed`, `desktop.project_recovered`, `repository.clone_progress` |
| App | `desktop.attention_prefs`, `desktop.interface`, `desktop.cloud` (the whole cloud profiles view), `desktop.settings_changed` and `project.settings_changed` (settings that arrived from another computer), `providers.detected_changed`, `provider_quota.updated`, `subscription_usage.updated`, `core_update.progress`, `slots.state`, `inbox.changed` |
| Specs | `ticket_created`, `ticket_updated`, `ticket_deleted`, `spec_record_updated`, `spec_chain_updated` |
| Spending | `spending.invalidated` |
| Missions | `agent_stream`, `agent_message`, `agent_message_withdrawn`, `agent_done`, `agent_error`, `agent_tool`, `agent_tool_result`, `agent_title`, `agent_live`, `agent_favorite`, `agent_message_updated`, `agent_context_usage`, `agent_usage`, `agent_limit_continue`, `agent_network_wait`, `agent_plan_reminder`, `agent_conversation_created`, `agent_conversation_changed` (another computer continued it, or this one did), `agent_queued`, `agent_dequeued`, `agent_queue_cleared`, `agent_queue_edited`, `agent_queue_removed`, `agent_steered`, `agent_input_started`, `agent_input_receipt`, `agent_system_row`, `agent_session_renewal`, `agent_session_notice`, `agent_subagent`, `agent_resident_state`, `agent_sessions_host` |
| Project | `project.agent_instructions_changed`, `background_process.started`, `background_process.exited`, `background_process.updated` |
| Code explorer | `file.summary_updated`, `file.summary_failed`, `file.summary_skipped`, `file.story_updated` |
| Plugins | `plugin.installed`, `plugin.uninstalled`, `plugin.health_changed`, `plugin.install_progress`, `plugin.prereq_install_progress`, `plugin.prereq_installed`, `plugin.headroom_progress`, `plugin.tapflow_status` |
| Jira | `jira.synced`, `jira.sync_error`, `jira.auth_expired`, `jira.outbox_changed`, `jira.degraded` |
| Companion | `mobile.device_paired`, `mobile.device_revoked`, `mobile.device_updated`, `mobile.gateway_state`, `mobile.pair_code` |
| MCP | `mcp.state`, `mcp.activity` |

A row of a mission that has files, in an event or in `GET /conversations/:id`, says in `attachments` what each one is (`filename`,
`mimeType`, `size`). One with `writtenAs` is a picture that the text of the row shows by its path, as the text says it.

What the agent of a mission says and does along a turn, with the id of each piece, which is that of the row it becomes
([what a turn says and does](../../server/modules/missions/README.md#what-a-turn-says-and-does)):

| Type | Says |
|---|---|
| `agent_stream` | `messageId`, `offset`, `delta`: these words go there in that message. A window that lacks what goes before reads the mission again. `attachments`, when the text shows one more picture by its path: the files of all that it shows by then; one that is not among them is not there |
| `agent_tool`, `agent_tool_result` | A call began or ended: `workId`, `do` (its kind) and `work` (the group as it is now). Without `workId` the call is still being written |
| `agent_message` | A row, whole: something said, the work of a group, or how the turn ended. One with the same id takes its place |
| `agent_message_withdrawn` | What was growing in `messageId` was the error of the provider, not of the agent: it goes, and no row comes for it |

Each has `turnId` and `origin` (`user`, `subagent`, `system`). They come in the order of what they tell: words, the row that closes
them, the call. `GET /conversations/:id` gives the rows and, in `live`, what is open: `turn` (null when none runs) and `streamingText`.
`answeredAt` comes when the person decided something of its Spec by another way than the conversation (a yes on the card, a delivery
approved elsewhere): a question that the agent wrote before then is not asked any more.

`agent_error` has `error` (what the provider said last), `code` ([why](../../server/modules/missions/README.md#why-a-turn-failed)) and
`provider`; `stored` when a row of the conversation tells it, and `card` when a card does.
