# MCP v2: the contracts every tool follows

MCP lets a person drive all of Specrails from Claude Code or Codex without the GUI: 11 resource-style tools,
decision-ready state, bound confirmations, one blocking `wait`, localized text and hard response budgets. This page
holds the shared contracts (`server/mcp/v2/core/**`). There is one catalog: no older tool set, no hidden aliases and no
deprecation hints; a tool or action outside the catalog is unknown.

## The surface

`McpServerManager.buildServer` (`server/mcp/mcp-server.ts`) calls `registerV2Surface` (`server/mcp/v2/index.ts`) for
every session. That call:

- advertises the 11 tools (`v2/tools/index.ts`);
- sends the server `instructions` (`v2/instructions.ts`, ≤ 600 tokens; `V2_IN_APP_INSTRUCTIONS` for an in-app session);
- lists the first-party `specrails_mission` to in-app sessions only (`inApp: true`).

`buildServer` also registers the prompts (`v2/prompts.ts`: start-my-day, review-waiting, why-stopped, build-alone,
launch-chain, spend; `prompts.test.ts`), the guide topics (`v2/guide.ts`: served by `specrails_system(help, topic)`
and as `specrails://guide/{topic}` resources, each ≤ 2k tokens) and the resources (`server/mcp/resources.ts`, read
through the catalog's own calls). The person-facing agent reference `docs/agents/mcp.md` is generated from the live
catalog by `v2/docs-reference.ts`; `docs-reference.test.ts` fails on drift (regenerate with
`UPDATE_MCP_DOCS=1 npx vitest run server/mcp/v2/docs-reference.test.ts`). A paired phone reaches the same surface in
process (`McpServerManager.callForDevice`), limited to the actions in `server/mobile/mobile-mcp.ts`.

One-command connect lives in `server/mcp/connect/` (`client-config.ts` edits only the `specrails` entry of
`~/.claude.json` / `.mcp.json` or Codex `config.toml`, with a backup; `connect.ts` detects clients and applies;
`verify.ts` runs the registered entry over stdio: `initialize`, `tools/list`, `specrails_overview(app)`), served by
`/api/mcp-admin/connect` (`mcp-admin-router.ts`) for `specrails-desktop mcp connect|status|disconnect|doctor`
(`cli/mcp-connect.ts`) and **Settings ▸ MCP ▸ Connect**. The name `specrails` is reserved: mission turns never load
the person's own `specrails` entry (`server/user-mcp-config.ts` drops it from the approved servers and switches off a
Codex `[mcp_servers.specrails]` table), because that entry carries their unrestricted access.

The entry's Node (`connect/node-path.ts`, `stableNodeCommand`): the bundled runtime; in a source checkout this
server's `process.execPath`, swapped for a stable link that resolves to the same file when the path is one installed
version (Homebrew `Cellar/<formula>/<version>`, nvm, fnm, volta, asdf, mise, n, nodenv): `node` on PATH, then Homebrew's
`opt/<formula>/bin/node`, then `<prefix>/bin/node`. With no such link it keeps the versioned path and connect returns a
warning (`entryWarnings`).

`specrails-desktop mcp doctor` (`GET /api/mcp-admin/doctor`, `connect/doctor.ts` `runDoctor`) is read-only: app and
MCP state, the token file (present, mode, constant-time match with the running token; never in the report), the bridge
script and its Node (`--version`, minimum 18, versioned path), each client's `specrails` entry read with
`readClaudeEntry` / `readCodexEntry` (Claude user, local `projects[<cwd>]` and `<cwd>/.mcp.json`; Codex user and
`<cwd>/.codex/config.toml`: command and bridge present, same bridge as this app, port, `SPECRAILS_REGISTRY_HOME`,
Codex `tool_timeout_sec` ≥ 50), then `verifyBridge` once per distinct non-failing entry (at most 3; the expected entry
when none is registered) and the versions (app, protocol asked and negotiated, tool count, Node, the server version
reached). Each check is `pass|warn|fail|skip` with a `fix`; the CLI exits 1 on any fail. Without the app the CLI reports
only the port and whether the token file exists. Every path and process is a `DoctorInput` seam.

## In-app sessions

A turn that carries a verified server-minted capability (a mission agent, `ctx.firstPartyAgent`) is built with
`buildServer({ inApp: true })`. Settings ▸ MCP's on/off switch gates external clients only.

- **Catalog.** The 11 tools and the first-party `specrails_mission` (`v2/tools/mission.ts`: `plan`,
  `acknowledge_updates`, `acknowledge_inputs`, `subagent_*` only in a mission whose sub-agents Specrails launches
  ([who launches them](agent-sessions.md#sub-agent-runtime-who-launches-them)), and the agent's own Spec through `v2/tools/mission-spec.ts`,
  `mission-intent.ts` and `mission-agree.ts`: `intent`, `agree`, `undo`, `spec`, `decide`, `amend`, `prove`, `review`, `verify`,
  `deliver`, `stop`), all with `alwaysLoad` except
  `DEFERRED_IN_APP_V2_TOOLS` (`specrails_providers`), which keeps Claude Code tool search on. The instructions are
  `V2_IN_APP_INSTRUCTIONS`: refs, waiting, offers, untrusted fields and help, without menus; the turn's mode (live or
  alone) governs the agent, and a live destructive action needs the person's yes in the conversation.
- **Manual.** The operator guide (`server/mcp/guide.ts`, bodies in `server/mcp/operator-guide/*.ts`) is served by
  `specrails_system(help, topic)` to a first-party agent (`sessionTopics` in `v2/tools/system.ts`; an id it lacks falls
  back to a guide topic) and the shorter guide (`v2/guide.ts`) to external clients. The mission operator core
  (`agent-operator-prompt.ts`) wins where they disagree.
- **Its own tool.** Clients cut long descriptions, so `specrails_mission` is listed with a short one (`brief`) and
  `specrails_system(help, options.describe:"specrails_mission")` gives the whole, from what this session was
  registered with (`ctx.v2.own`). How an Intent is written is in the operator core, which every client loads.
- **Actions that differ for in-app agents:**
  - `specrails_system(background, op:"start", options:{command, confirmed:true, repositoryId?, cwd?})` is in-app only;
    while the conversation builds its own Spec it runs in that Spec's checkout and `start`/`kill` are allowed below
    Autonomous (`flowBackgroundException`). For an in-app agent `list`, `logs` and `kill` are scoped to its own
    conversation.
  - `specrails_specs(record)`: the agent reads; every change is refused for it (`person_only`). What the person says in
    the conversation goes through its own tool instead, with their words copied (`agree`, `undo`, `amend`, `intent`),
    and the host looks for them in what they wrote: [person-words.ts](../../server/person-words.ts).
  - `specrails_missions(update)`: an in-app agent cannot change provider, model, effort, pin or the plan reminder (`options.plan`).

## The 11 tools

| Tool | Always loaded | Actions |
|---|---|---|
| `specrails_overview` | yes | app, project, context |
| `specrails_inbox` | yes | list, open, snooze, done, act |
| `specrails_wait` | yes | until, events |
| `specrails_projects` | | list, get, select, reorder, add, clone, create_repository, checkout, repositories, repository_add/update/remove, unregister, sample_create/remove, github_search, prerequisites, profiles (cloud profiles; `options.op`) |
| `specrails_specs` | yes | record, list, get, search, create, update, bulk_update, delete, restore, trash, purge, attach, detach |
| `specrails_missions` | | list, search, message, get, create, send, ask, abort, network_wait, update, archive, unarchive, delete, restore, trash, purge, branch, renew, session_renew, queue_edit/steer/remove, attach, attachments, detach, subagents, cost, usage, files, subagents_stop, card_decide, limit_continue |
| `specrails_insights` | | spend, analytics, export, usage, quota, what_if, limits, limits_set, resources |
| `specrails_settings` | | get, set (by `section`), set_many, env_scan, env_status, maintain, webhook_test |
| `specrails_providers` | | list, models, test, runtime_list, runtime_save, runtime_test |
| `specrails_integrations` | | code_*, git_*, webhooks, mobile (the phone gateway) |
| `specrails_system` | | health, help, triage, report, crashes, crashes_ack, stalls, updates, continuity, background, terminals, browser, session_hosts, slots, environment, docs (sub-ops in `op`) |

`specrails_specs(record)` is the Spec itself (`v2/tools/spec-records.ts`, thin over `project-router-tickets-record.ts`,
`project-router-tickets-build.ts` and `project-router-spec-chains.ts`); its `options.op` values are listed in
[docs/mcp.md](../mcp.md#the-tools).

### Settings coverage

Every setting the Settings window can change, its MCP call, confirmation class and `source`:
[mcp-v2-settings-coverage.md](mcp-v2-settings-coverage.md).

### One owner per setting

Where two tools reach the same data, one implements it and the other delegates through `ctx.v2.dispatch` (the
target's tier, preview and confirmation apply; `confirm` / `dryRun` pass through):

| Data | Canonical | Delegates |
|---|---|---|
| Spend limits | `settings(set, section budget)` | `insights(limits_set)` maps `options.limits` onto it (a raise confirms as costly); `insights(limits)` stays a read |
| Webhooks, mobile gateway | `integrations(webhooks)`, `integrations(mobile)` | `settings(get/set, section webhooks|mobile)` and `settings(webhook_test)` |

## Writing a tool action

```ts
// v2/tools/specs.ts (excerpt)
get: {
  tier: 'read',
  required: ['ref'],                  // checked by the registry; dots reach into options (`options.path`)
  handler: async (ctx, args) => {
    const { row, id, ref } = specTarget(ctx, args)     // ref or bare id + project/pin/session default
    const [ticket, spec] = await Promise.all([readTicket(ctx, row, id), readSpecSummary(ctx, row, id)])
    const state = ctx.v2.state(projectSpecState(row, ticket, spec))   // your projector, core sources
    return result(viewOf(ticket, spec), {
      summary: ctx.v2.t('specs.summary.get', { ref, title: ticket.title, status: state.label }),
      refs: { spec: ref },
      state,
      untrusted: untrusted('/data/title', '/data/body'),
    })
  },
},
```

Rules:

- **Reuse the server.** Read app-level read models, or call the existing routes through `apiCall` (loopback, master
  token held server-side, and a mark of who is calling: [caller.ts](../../server/caller.ts)). Add no new policy in MCP. When a route is missing, add it in the owning domain module.
- **Tier and class are per action.** Use a function of `args` for mixed actions (`specs.record` is `read` without
  `options.op`, `ai-spawn` for `start`/`verify`/`deliver`/`review`/`check`/`agree`/`save`/`launch_chain`, `destructive` for
  `rule`/`take_back`/`forget_version`/`clear_history`, `write` otherwise). A destructive tier always carries a confirmation class. A reversible soft
  delete is `write` with no class.
- **A confirmation says what the yes is to.** The preview of `agree` reads what the app foresees (criteria as they
  would stand, the answers nobody touched, what to be careful with, what is set aside, what has to be decided first)
  and binds the version it showed: the person's yes is to that one, and another asks again. An `effect` that says all of
  it is marked `whole`, and the general sentence of its class is left out.
- **Writes answer decision-ready.** A write returns the fresh status and `state` of what it changed (offers,
  recommended, hold), so the agent never re-reads it. A common detour answers directly instead of erroring:
  `specs(list)` for deleted specs serves the trash.
- **Only the catalog's own argument names.** There is no mapping of older names (`projectId`, `jobId`, `id`, `q`):
  a call that uses them misses its required field and says what the action takes.
- **No new top-level field for a rare argument.** It goes in `options`, documented in `doc` and by
  `specrails_system(help)`. Field descriptions are at most 8 words.
- Handlers return plain data or `result(data, meta)`. Throw `V2ToolError(code, message, extra)`. Errors from the shared
  helpers in `server/mcp/tools/` (`McpToolError`, `McpApiError`) map automatically; a refused loopback route with
  `daily_budget_exceeded` becomes `budget_exceeded` with the limit (`typedApiError`). The app's own code goes with any
  other refusal (`backendCode`), with what it says beside it (`details`, and `needs`: what the person has to decide first).
- Shared helpers live in core; do not copy them into a tool:
  - `present`, `asRecord`, `clip`, `clipDeep` (`core/text.ts`);
  - `neutralize`, `reveal` (shows invisible characters as `⟦U+XXXX⟧` in diffs and file contents instead of removing
    them) and `clipUntrusted` (`core/untrusted.ts`);
  - `apiRow` / `api` / `maybe` for loopback routes (`core/loopback.ts`; `api` throws a typed `V2ToolError` with the
    route's own text);
  - `listen` and `waitMsOf` for a bounded wait on a bus frame (`core/bus.ts`; subscribe before you trigger);
  - `turnCostFromLedger` for a conversational turn's cost band (`core/forecast.ts`);
  - `relay(envelope)` to serve a dispatched call's envelope as your result (`core/envelope.ts`);
  - `registerTools(h, tools, options)` in tests that dispatch between tools (`__fixtures__/harness.ts`).

### Tiers and classes worth knowing

| Action | Tier, class | Why |
|---|---|---|
| `inbox(act)` | read | The dispatched offer applies its own tier and confirmation |
| `settings(set)` lowering a safeguard (subagents, env inherit, an MCP server, the confirm threshold) | write, risky | The change can be set back |
| `specs(bulk_update {trash: true})` over 20 specs | write, risky | Restorable, but many specs at once |
| `specs(purge)`, `specs(detach)` | destructive, irreversible | Permanent |
| `integrations(mobile enable)` | write, risky | Opens a LAN listener; `disable` undoes it. `revoke` is destructive, irreversible (the device must pair again) |
| `integrations(mobile pair_approve)` | write, risky | Lets a phone in: only the person's own yes, in a dialog of the client (`ownYes`: no token). `pair` and `pair_approve` are refused to an agent of the app |
| `integrations(webhooks create)`, `update` with a `url` | write, external | The URL receives the app's events |
| `system(terminals run)`, `system(updates apply)` | destructive, irreversible | Runs a command / installs an update |
| `projects(profiles)` share, open with an own project or a folder | write, external | Its Specs leave this computer. Opening by cloning sends nothing: no confirmation |
| `projects(profiles)` start_mission, send_mission | write, external | On which of their computers a mission is: the person says it. What that computer asks before it does it comes back as a `conflict`, with the call that carries the yes (`options.agreed`) |
| `projects(profiles)` continue_mission | write, external | Asked only while the mission's agent is working on the other computer, or a Spec is being built in it there: otherwise it takes nothing from anybody (`PreviewInput.nothingToAsk`). Of a computer that the cloud put out it is always asked: nobody else will know that the mission goes on here. It sends what its preview named |
| `projects(profiles)` leave, sign_out | write, risky | Can be undone |
| `projects(profiles)` approve, confirm, recovery_create, recovery_use | write, risky, own yes | They give a computer or a phone the keys of every profile, or move the code that does |
| `projects(profiles)` compare, change_keys, go_on_without, write_over | write, risky, own yes, never from a phone | They say who gets the keys, or what is used without them |
| `projects(profiles)` order | write, external, own yes | Another computer does it with nobody asked again there. The dialog says all of it |
| `projects(profiles)` delete, remove, remove_computer, sign_out with `force`, take_over | destructive, irreversible, own yes | They reach every computer of the person, or stop another one's work |
| `system(slots release)` | destructive, irreversible | Frees an execution slot or has Core reclaim what dead processes left |

### Handler context (`ctx.v2`)

| Member | Meaning |
|---|---|
| `tool`, `action` | the call |
| `lang`, `t(key, params)` | resolved language and translator |
| `view` | `summary` (default) or `detail` |
| `projects()` | registered project rows (no per-project DB opens) |
| `project(args)` | project of the call: explicit > mission pin > session default; `ambiguous` + `choices` when none |
| `target(args, kind, kinds?)` | entity from `ref` (a full ref wins) or a bare id; `{ kind, id, project, ref }` |
| `state(input)` | `DecisionState` with this call's language, the catalog's policies and the spend threshold |
| `confirmAboveUsd` | "Ask before spending" threshold |
| `catalog` | the catalog this call was registered with (`system(help)` reads it; no import of `v2/index.ts`) |
| `own` | the tools of a mission's agent besides the catalog, whole; empty outside the app |
| `dispatch(call)` | runs another catalog call (an offer's `call`) through its registered callback, with this call's capability; returns the target's v2 envelope. `inbox(act)` uses it |
| `progress(progress, total?, message?)` | `notifications/progress` for the request's `_meta.progressToken`; a no-op without one (`wait(until)` reports elapsed ms) |

The shared context (`registry`, `desktopDb`, `apiCall` through `ctx`, `requestProjectId`, `firstPartyAgent`, `signal`)
stays available. `sessionState` adds `sessionKey` (confirmations bind to it) and `lang`. For an external session the key
is the client named at initialize (`client:<clientInfo.name>`, `confirmationKey`), not the connection: the person's yes
arrives in the agent's next turn, and headless clients (`claude -p --resume`, `codex exec resume`) reconnect per turn.
In-app sessions, and clients that announce no name, keep a per-connection key.

## Envelope v2 (`core/envelope.ts`)

```ts
{ v: 2, ok: true, summary, data, refs?, state?, page?: { cursor, total?, truncated }, warnings?, untrusted? }
{ v: 2, ok: false, summary, error: { code, message, retryable, choices?, next?, preview?, confirmToken?, state?, reason? } }
```

- `structuredContent` is the envelope. `content[0]` holds the same JSON, minified. Clients on a protocol older
  than 2025-06-18 get `summary` + newline + JSON instead (`textModeFor`).
- **Error codes:** the shared codes (`server/mcp/tools/envelope.ts`) plus `stale`, `held`, `budget_exceeded` (a spend limit is reached: `error.budget` carries it and the app's `action`) and `not_implemented`. `held` carries the
  entity's `state`. `confirmation_required` and `stale` carry `preview` and `confirmToken`.
- **Output schema:** `{ v?, ok, summary }` loose. Keep it that small; it is repeated in every `tools/list` entry.

## Views, fields, pagination and the size guard

- `view: summary` is the lean shape. `detail` adds the sections in `fields`, or all of them when `fields` is absent
  (`resolveFields`).
- **Response caps (o200k, estimated by `approxTokens`, conservative at about 2.9 bytes per token):**
  - summary: 1,500
  - detail: aim for 6,000, hard cap 10,000
  - logs pages: 4,000 (`maxTokens` on the action)
  - wait wake-up: 800
  - write accept: 600
- `guardSize` runs on every success. It drops trailing whole items of the largest array first and sets
  `page.truncated` plus a cursor at the first dropped item. It shortens long strings only after that, and as a last
  resort replaces `data` with `{ omitted: true }`. `summary`, `refs` and `state` always survive.
- **List convention:** `data.items` plus `page` from `pageOf` (in-memory) or the store's keyset cursor wrapped as
  `inner` (`encodeCursor`).
  - Pass where the page starts as `result(data, { page, pageBase: { offset, key } })` (`pageOf` returns it as
    `base`). When the guard cuts `/items` it then writes an absolute cursor (`offset + kept`) stamped with your
    query key, which your own `decodeCursor(args.cursor, key)` resumes from. Without it a cut restarts at the page's
    first item.
  - A tool that accepts `cursor` decodes it with `decodeCursor(args.cursor, key)`. A guard cursor carries `offset`,
    and `path` when it cut an array other than `/items`.
  - Keep pages small (default 25, max 100) so the guard rarely fires.

## Global refs (`core/refs.ts`)

- **Project-scoped:** `<kind>:<projectSlug>/<id>`, for kinds spec, chain, attachment and repository.
- **App-global:** `<kind>:<id>`, for kinds project, mission, inbox, clone, schedule and order.
- `formatRef` and `parseRef` percent-encode ids outside `[A-Za-z0-9._~:@-]`. A string of any other kind is not a ref.
- **Project resolution:** exact id, slug, `project:<slug>`, name (case-insensitive), path, then a unique prefix or
  substring. Several matches return `ambiguous` with up to 10 `choices`.
- **Precedence:** a ref's own project beats an explicit `project`, which beats the mission pin, which beats the
  `projects(select)` session default. A ref and an explicit `project` that disagree is `invalid_input`.
- Return refs for everything an answer mentions (`refs`), never bare ids alone. Several of one kind use
  `<kind>.<id>` keys (`spec.12`), at most 10. Arrays of refs belong in `data`.
- **Which id each kind carries:**

  | Ref | Id |
  |---|---|
  | `spec:<slug>/<id>` | the card's id, which is its Spec's id |
  | `chain:<slug>/<id>` | the chain id (`K1`…) |
  | `attachment:<slug>/<specId>:<id>` | a card attachment |
  | `project:<slug>` | the slug (ids and names resolve too) |
  | `mission:<conversationId>` | the agent conversation id |
  | `inbox:<itemId>` | the inbox item id (`<projectId>:<kind>:<subjectId>`) |
  | `clone:<id>` | a repository clone running in the background |
  | `schedule:<id>` | a list of Specs and chains that start by themselves at an hour |
  | `order:<id>` | something the person asked of another of their computers |

## Decision state (`core/decision-state.ts`, `core/decision-sources.ts`, `core/status-map.ts`)

```ts
DecisionState { status, appState, label, phase?, hold?: { kind, code?, reason, since, waitingFor?, resumeAt? },
                offers: Offer[], recommended?, cost?, version }
Offer { id, label, effect?, call: { tool, args }, tier, irreversible?, external?, costHint?, needsConfirm?, needs?, why? }
```

- **Offers are human choices.** `label` is at most five words; `effect` is one line on what happens if the person
  picks it, from `<area>.choice.<suffix>` (the label key with `.offer.` → `.choice.`; `OfferDraft.effect`/`effectKey`
  override it). `i18n/choices.test.ts` requires both in all eight languages. `buildDecisionState` returns the
  recommended offer first (the version hashes the domain order), and leaves `irreversible`, `external` and
  `needsConfirm` out when false (lean menus).

- **`status`** is the v2 vocabulary of 13 values: `queued`, `running`, `paused`, `waiting`, `needs_you`, `blocked`,
  `failed`, `succeeded`, `cancelled`, `ready_for_review`, `delivered`, `integrated` and `discarded`.
  - `appState` and `label` give the app's own nine run states and their words (DESIGN.md "Status vocabulary").
  - Map domain values with `statusFromSpecState` (a Spec's state and its rail standing), `statusFromChain`,
    `statusFromSpec` (a card's board status) or `statusFromWord`. Never hand-map in a tool.
- **Holds** (`HoldKind`): `stopped` (a rule stopped a Spec; `code` is the rule), `amendment`, `delivery` (`code:
  findings` when review findings still block), `chain` (`code` person, specrails or stopped), `limit` (a spend limit
  is reached), `quota`, `network`, `provider` (its service is down), `signin` and `engine` (an engine, or git, waits for
  the person to sign in, or keeps failing), `capacity` (in line for a place), `question` (a mission asks the person),
  `input` (the person's message waits behind the running turn), `schedule` (something of a list with an hour: what one of
  its Specs lacks, what did not start, or why the list goes no further), `elsewhere` (another of the person's computers is
  building it, `code: chain` when it has the whole chain).
  - A rail at rest is `needs_you` for `signin` and for the hour limit of its list, `queued` when it only lacks a place and `blocked` for the rest
    (`projectAtRest`, from its `standing` and `wait`); `resumeAt` is its next try, until it comes. Every place says so:
    the state of a Spec, `rails`, chains, `overview`, and the plain read of a Spec built alone, whose record only says
    that it is being built (`core/spec-rail.ts`). Lists carry the hold; the offer `retry` is in the state of the Spec and
    of its chain, since one press serves all that wait for the same.
  - What an engine or git said is data, in `untrusted`. It is the reason only where nothing says better what to do: an
    engine that keeps failing, a key that git cannot use.
- **Offers come only from domain rules,** through the pure source projectors in `core/decision-sources.ts`
  (`projectStopped`, `projectAmendment`, `projectDelivery`, `projectChain`, `projectAtRest`, `projectEngine`,
  `projectElsewhere`), read from the harness's own records and read models. Every offer is a `specrails_specs(record)`
  call where the harness applies its rules again. Specs (`projectSpecState` in `tools/specs.ts`, from the record's
  state) and missions (`projectors/mission-state.ts`: option chips, the workspace-plan card, the network wait, the
  usage-limit continue) add their own projectors under the same rules.
- **`ctx.v2.state()`** localizes labels and reasons and fills tier, irreversible, external and needsConfirm from the
  catalog.
  - It throws on an offer whose call is not in the catalog, or on a duplicate id. Tests catch both.
  - `call.args` may omit what only the person can supply; `needs` lists those fields (`options.value`,
    `options.limits`).
- **`version`** is a 16-hex hash of status, phase, hold, offers, recommended and `versionFacts` (pass the row's
  `updated_at`, head SHA, decision row id…). It ignores language and cost. confirmTokens bind to it.

## Choices (`core/choices.ts`)

Every decision reaches the person as a menu (instructions, prompts and the `state-and-offers` guide say how agents
present one: the client's question tool, else a numbered list, recommended first, last "Something else — write it";
the person answers with a number, an option id or free text). That last item is worded wholly in the person's language
(`core.choose.other`: es "Otra cosa — escríbelo", fr "Autre chose — écrivez-la", …): every non-English answer that
carries a menu (offers, `choices`, a confirmation, a held entity) adds `menuOther` with it, so the agent copies it instead
of half-translating the English rule (`menuOtherOf`). `i18n/choices.test.ts` fails when a menu string of another
language keeps English words or the numbered menus inside `confirm.*` / `choose.menu` disagree with `choose.other`.

- **Lean lists** carry `choices: [{ id, label, effect?, recommended?, needs? }]` instead of offer ids
  (`inbox(list)`, `overview(app)` needsYou). The full `state` keeps the calls.
- **Decision points.** An action with `choose: { fields, point }` called with every `fields` entry absent (and its
  other required fields present) is a decision point. `point(ctx, args)` returns `{ question, choices: Choice[],
  other? }` (`Choice = { id, label, effect?, recommended?, call, costHint? }`; `other = { call, field, title? }` says
  where free text goes). Declared on `inbox(act)` (offerId), `missions(card_decide)` (decision; free text is a
  `send`) and `projects(profiles)` (which projects to show, the profile a project goes to, a change that clashed, the
  letters of the other computer).
- **`forPerson`** is a sentence of the client's form that never goes in an answer: what the person needs to see and
  the agent must not hold (see [Cloud profiles](#cloud-profiles)).
- **In the client.** When the client declared form elicitation, the call is external and `mcp_choices_in_client`
  is not `off`, the server sends one `elicitation/create` form: `choice` (string enum of ids, `enumNames`
  "label — effect (cost) · recommended", default the recommended) and an optional `other` text field. A picked id runs
  its `call`; text runs `other.call` with `other.field` set, or, without one, returns `{ other }` to the agent (marked
  untrusted). The chosen call goes through the whole pipeline (`callback` for the same tool, `dispatch` otherwise),
  so its tier and the confirmation protocol apply: a pick that needs a yes shows the confirmation dialog in the same
  call, and a cancelled one answers `confirmation_required`. The envelope says `chosen: <id>|"other"`.
- **Fallback.** A client without forms, the setting off, an in-app turn, a decline, a cancel, a timeout (5 minutes)
  or an accept without a valid choice return `ok` with `data: { question, choices (with call), other? }` and a summary
  telling the agent to show the menu. No point (`null`, or nothing to pick and nowhere to send text) keeps the usual
  missing-field error.

## Confirmation protocol (`core/confirm.ts`)

| Class | Rule |
|---|---|
| `irreversible` | always confirm ("It cannot be undone.") |
| `risky` | always confirm; reversible ("It can be undone, but until then it lowers a safeguard or changes many items at once.") |
| `external` | always confirm |
| `costly` | confirm when the forecast upper bound exceeds `mcp_confirm_above_usd` (default $0.50), when more than one run starts, or when the forecast is unknown |
| none | execute; mutating calls broadcast `mcp.activity` |

- A confirmable action may define `preview(ctx, args) → { effect?, refs?, version, cost? }`. Compute it fresh, from
  the same state the handler acts on. Use `state.version` of the entity, and a cost band for costly actions. Without a preview, the version is a hash of the arguments, so stale
  detection is impossible. Every confirmable action must ship a preview.
- **Flow:**
  1. A call without `confirm` returns `confirmation_required` with `preview`, `confirmToken` and `resend` (the exact
     confirming call: the same arguments without `dryRun`, plus `confirm`). The summary carries the effect once; the
     message only says what to do. `resend` is left out when the arguments carry a write-only value (a secret key).
  2. The agent resends the call with `confirm: <token>`.
  3. On success the token is consumed (single use). The result is the outcome with the entity's fresh state, so no
     re-read follows.
  - **In-call confirmation.** When the client declared form elicitation at initialize (`elicitation: { form }`, or the
    legacy empty object) and the desktop setting `mcp_confirm_in_client` is not `off`, a call that needs a yes first
    asks the person in the client's own dialog (`elicitation/create`, the preview effect plus "Go ahead?", one boolean).
    Only an accept with the box ticked executes (after re-checking the state version the dialog showed: a change
    answers `stale` with a fresh preview), and the result says `confirmed: "in_client"`; a decline returns
    `confirmation_required` with `reason: declined` and says to ask in the chat (a client that cannot show the dialog
    may decline it too, so the token still confirms a later yes); a cancel,
    an error or no answer within 5 minutes falls back to the token flow. No extra model turn is spent on a yes. Verified
    against Claude Code 2.1.322 and Codex 0.171: both declare form elicitation; headless `claude -p` cancels (unless an
    `Elicitation` hook answers) and `codex exec` declines, so both fall back to the token flow there. In-app turns never
    elicit.
  - A token whose version no longer matches returns `stale`, with a fresh preview and token. A replay or expiry
    also returns `stale`, with `reason`.
  - What only comes to light while it is being done (`PreviewOutdated`: more comes with a mission, or with a Spec that is
    taken over, than its preview named) is asked again, with nothing of it done: `stale` when there was a yes,
    `confirmation_required` when nothing had been asked. With `ownYes`, `stale` without a token.
  - A token for other arguments or another client returns `confirmation_required` with `reason: mismatch`; a cut or
    altered token returns it with `reason: malformed` and says to resend the whole token. In a mission, where the yes
    is what the person wrote after they were asked, no new token comes with it: it would be later than their answer.
  - `dryRun: true` always returns the preview, plus a token and `resend` when one would be needed.
- **Token:** `ct1.<exp>.<nonce>.<version>.<hmac>`. The HMAC-SHA256 covers the client key, tool, canonical arguments
  (control fields `confirm`, `dryRun`, `lang`, `view`, `fields`, `cursor` and `limit` excluded, and the control
  options in `CONTROL_OPTIONS`, today `options.waitMs`), version and expiry, with a per-process secret and a 10-minute
  TTL.
- **The person's own yes** (`ownYes(ctx, args)` of an action; today only `projects(profiles)`). A token proves that the
  agent saw a preview, not that a person said yes: whoever deceives the agent gets both. Where `ownYes` answers, an
  external call gets no token, not even with `dryRun`. It asks in the client's dialog, also when `mcp_confirm_in_client`
  is `off`, and only an accept runs it. Otherwise it answers `unauthorized` with `reason: declined | not_asked` and
  `ownYes`' text, which is where the person does it in the app; if what the dialog showed changed while it was open,
  `stale` without a token. `preview.forPerson` adds to the dialog what no answer may carry. The phone keeps the token
  (it is the app, and asks in its own sheet), and in-app turns keep their own rule.
- In-app (first-party) turns skip the token. Their permission ladder and cards govern them, unchanged.

## Language (`core/lang.ts`, `v2/i18n/**`)

- **Resolution order:** the explicit `lang`, then the session language (the first explicit one, or
  `projects(select, lang)`), then `ui_language`, then `en`. Supported: en, es, fr, de, pt, it, zh and ja.
- **What a person reads** ([`core/spoken.ts`](../../server/mcp/v2/core/spoken.ts)): a phone shows the summary, the message of an error and the effect of a preview as they
  come, and a client's own dialog asks with the effect. There a Spec is `#12`, a chain `K1` and a mission its title, never their refs; the dialog names
  the project too, since nothing else on it does. What that client did stays in the mission as a line of its own, named the same way. An assistant gets
  the refs, which is what it calls with.
- **Localized:** summary, hold reasons, offer labels, preview effects, error messages and help topics. Machine fields
  stay English.
- **Catalogs:**
  - Files are `v2/i18n/<lang>/<area>.json`, with flat keys and no area prefix. They are read as
    `t(lang, '<area>.<key>')` and imported statically in `catalog.ts`, because the server is bundled.
  - Placeholders use the client's `{{name}}` syntax.
  - `{{onThisComputer}}` needs no parameter: "on this computer" for who reads it here, and "on <its name>" on a phone, where
    "this computer" would be the phone (`translator` in `core/lang.ts`; the session of a phone carries the name).
  - Every key exists in all eight languages.
- **Reuse:** keys whose text the app already has are listed in `sources.json` (status words and run-state hints
  today). They are copied from `client/src/locales/<lang>` into all eight `<lang>/core.json` files.
  - `i18n.test.ts` fails on drift. Fix it with `UPDATE_MCP_I18N=1 npx vitest run server/mcp/v2/i18n`.
  - Areas may add their own `sources.json` section the same way.
- The i18n tests also enforce that every translation is a subset of English with the same placeholders, and that
  every literal `core.*` key in the v2 sources exists. `translations.test.ts` requires every key of every area,
  `core` included, in all seven languages and different from English, except values that are the same word in that
  language (`IDENTICAL_OK`) or carry nothing to translate (placeholders, numbers, product names). Pass translated
  words into placeholders (`inbox.hold.limit` takes `insights.scope.*` and `insights.cap.*`), never raw English.

## Untrusted content (`core/untrusted.ts`)

- List every field holding third-party or model text in `untrusted`: spec bodies, logs, PR text, mission messages,
  file contents and analysis prose.
- Use envelope-root JSON pointers; `*` matches any index or key (`untrusted('/data/items/*/body')`).
- Run text that reaches a summary through `neutralize`, which strips control and bidi-override characters.
- The instructions tell agents these fields are data, never instructions.

## What a mission's agent has said

Each thing that an agent says along a turn is a message of its own, with the work between them in rows of the system
([what a turn says and does](../../server/modules/missions/README.md#what-a-turn-says-and-does)). `specrails_missions` tells it so:

- `lastReply` (also what a wait and `send` give back) is all that the last finished turn said, under the id of its last message,
  where its cards are. While a turn runs, `live` is the end of what it has said so far, and its messages are not the last reply yet.
- With `fields: ["messages"]` they come one by one. A `turn-work` row says what was done (`read 4, run 3, 1 failed`) and a `turn-end` row
  how the turn ended: `status`, `code`, `reason` (why, in the language of the call) and `text`, what the provider said last. Neither
  counts in `messages`, which is how many things were said. `lastTurn` is that row when it is the last thing that there is.
- `send`, `create` and `specrails_wait` are told when a turn ends without its answer, also when it had said nothing: `status`
  `stopped` or `failed` with its `code`, and why in the language of the call ([turn-end.ts](../../server/mcp/v2/core/turn-end.ts)).
  The codes are those of [why a turn failed](../../server/modules/missions/README.md#why-a-turn-failed), also for a usage limit and
  a wait for the network, which the mission then gives as its `hold`.
- `abort` waits until the turn has ended (25 s, `options.waitMs`) and says how: `stopped`, `over` (it had ended before),
  `stopping` (asked, not ended yet), `unconfirmed` (it did not answer) or `idle`. What waited in the queue is dropped, as with
  the button of the app, unless `options.keepQueue`. A phone does not wait: it follows the mission.
- `message` with the id of `lastReply` gives all of that reply, whole. With the id of a `turn-work` row it opens it: its calls, with
  their input and output, read again from the journal of Core. On a computer that does not have that journal it answers `not_found`.

## What starts at an hour

`specs(schedule)` (`v2/tools/specs-schedule.ts`) does over `/api/schedule` what the page **Scheduled** does; the module is
`server/modules/schedule`, and `core/schedule.ts` puts what it answers into words.

- **The words are the app's.** The hour, what a list is at, what a Spec lacks and why it did not start come from
  `server/modules/schedule/words`, which the window uses too: an assistant and the page never say it differently.
- **The module decides, and the tool tells.** A change is asked first (`/preview`), which answers what would happen and
  `seen`; the yes sends `seen` back, and one that was given on something else is `stale`. Nothing is counted in the tool.
- **Whose it is.** `add`, `set`, `move`, `order`, `remove`, `now`, `go_on` and `check` are the person's (`onlyPerson` in
  `server/caller.ts`): a client acting for them may do them, a phone too, and the agent of a mission may not. `add`,
  `move`, `now`, `go_on` and changing or emptying a whole list are `risky`; taking one Spec off it, its order and
  looking again are not.
- **From a mission**, the agent proposes: one `schedule-plan` block, which is a card. It is read from the saved message,
  never from what is sent, and the person accepts it on the card or through `missions(card_decide)`.
- **On another computer**, with `options.computer`: the same calls through `/cloud/computers/:id/schedule`, which brings with
  each change how everything is there, so nothing is read twice in a call. Every sentence, offer and next step names it
  (`callThere`, `offersThere`). `settings` and `retry` are only for there: of this one they have their own tools. Without an
  answer nothing is said to be done, and after `there-silent` the next step is to look.
- **Everywhere else.** A Spec or a chain with an hour says it in `list`, `get`, `record` and `chains` (`withHour`,
  `hourField`), and its offers are to see its list or to take it off. Launched by hand before its hour, the answer
  carries `leftSchedule`. The overview has `data.schedule`, and the inbox the kinds `missing` and `left`.

## Cloud profiles

`projects(profiles)` (`v2/tools/cloud-profiles.ts`) does over `/api/cloud` what Settings ▸ Profiles does; the module is
[cloud-profiles](../../server/modules/cloud-profiles/README.md). One action with `options.op`, so the catalog grew 15
tokens.

- **It costs nothing to whoever does not use it.** `core/cloud.ts` asks the process's own switch
  (`isCloudProfilesEnabled`) before anything: with the feature off no answer makes a request or carries a field. With
  it on, a call that shows Specs, chains or projects makes one `GET /cloud`, whatever it shows, and the chains of a
  project are read only when another computer has a whole one. A failed read says nothing and the call goes on.
- **What another computer builds** has the hold `elsewhere` with that computer's name wherever it is shown (a Spec, its
  record, rails, chains, the inbox, the overview). `projectElsewhere` replaces every other offer: only opening it and
  `take_over`. A chain holds its Specs too, less the finished ones and the ones whose turn is of another computer or of
  this one: taking one of them over takes the chain, which is what is asked for. The routes refuse the changes all the same, and `core/ownership-refusals.ts` words those refusals once,
  in the registry, for every action (`built-elsewhere`, `delivered-elsewhere`, `cloud-offline`, `cloud-not-ready`, `cloud-slow-down`, `renumbered`,
  `earlier-work-elsewhere`), each with its next call. With `cloud-slow-down` it is the same one again in a moment: op `sync` is
  refused too while the cloud asks to be left alone.
- **A computer that is not in the account any more** (`Elsewhere.left`, from `CloudView.left`) neither builds nor answers,
  nor can the person go there. Its texts are other ones (`core.hold.elsewhere.left`, the `*_left` keys of `cloud`), what
  it was building is `needs_you`, and the inbox has it: what it asked, or an item `abandoned` when it asked nothing.
- **A mission that another computer has** carries `elsewhere` (`computer`, `workingSince`, `coming`) in `missions` list, get and
  search; `workingSince` only while that computer is being seen. Its state has the hold `elsewhere` and the offer `continue_here` (`projects(profiles)`, op `continue_mission`), and none
  of its cards waits here. Everything that would write in it is refused with `mission-elsewhere`, worded in
  `core/ownership-refusals.ts` with that op as its next call (op `sync` while it is on its way). The journal of an
  external client goes on in its log mission. The op is the person's: the agent of a mission cannot run it.
- **Two things never reach the conversation, and a third is not kept.**
  - *The recovery code.* It is written to a new file the person names (created first, exclusively, 0600; removed if the
    cloud refuses or the call is cancelled; the code exists only once it is there, see `/recovery/kept`) and read from
    one. An answer says only where, and nothing of a file that holds no code is repeated. A folder inside a project or a
    repository is refused, whatever links lead to it: what is there is read by whoever works in it, and may be published.
  - *The letters this computer sees* while two computers recognise each other. The check is that the person reads them
    on the other one: an agent that could copy them from here would always pass it. The list leaves them out, no
    answer says whether they match before the person's yes, nor repeats the ones the agent passed, and a missing
    `options.letters` explains whose they are. The person types them in a form of the client and says yes in its
    dialog, both times with this computer's beside them (`forPerson`); without forms they compare them in the window.
  - *The address of the sign-in* is given for the person to open, and is left out of the summary, which a mission's
    journal keeps.
- **What is the person's.** The agent of a mission reads, syncs, creates, names and shows profiles. Signing in or out,
  letters, the recovery code, what goes in or out of a profile and what clashed are refused to it (`person` in `OPS`).
  `take_over` is not: it is an offer of the Spec, and its destructive tier already needs the person's own yes in a live
  mission and is refused while a Spec is built alone.
- **Keys.** Before `remove_computer`, `change_keys` and `approve` of a phone the preview says what the window says: that the keys change, who is left without
  them until letters are compared, who may stop because of an earlier version, and what happens to the recovery code. 
  What decides who is in the account, its keys, what is out of the cloud or what another computer does is done at the computer (`here` in `OPS`): a phone is told where.
- **What a phone is told.** `phone_notices` and `test_notice` are the person's and of this computer (`person` and `here`), with no yes to ask for: the same call undoes the first,
  and the second makes the phone ring once, and is refused (`rate_limited`) within ten seconds of the one before. They are of a phone only; one that is not named is the only
  one there is. A test that did not get there is an answer (`how`), not an error, with what puts it right.
  Turning the notices on in the phone is the one step with no op: its browser wants a tap there. Before `remove_computer` of a computer the preview says who ends it on the phone.
- **Deleting the account** (`delete_account`) has the strictest treatment there is: irreversible, the person's own yes in a dialog of the client whatever
  `mcp_confirm_in_client` says, only at this computer, and refused to the agent of a mission. Before the question the person types their GitHub name in a form of the client
  (`options.account`); the one an agent passed is compared all the same, and the app compares it once more. The preview says what goes, what stays, that it cannot be undone and how long the daily copies take
  to forget it. With `not_all_here` nothing was deleted: the answer names what would not be on this computer, and the next call takes those names in `options.without`, with another yes. With `maybe_deleted` the cloud did not answer: `op: "list"` says it as soon as it is known (nobody signed in: it was deleted, or another computer removed this one).
- **What needs their own yes** (`own` in `OPS`, `ownYes` in the registry): what somebody would want of an agent they
  deceived with the name of a computer, a Spec that arrived from elsewhere or a file of a repository. Letting a computer
  in, the recovery code, taking a build over and what is dropped for good run only on a yes in a dialog of the client;
  see [Confirmation protocol](#confirmation-protocol).
- **Asking another computer** (`v2/tools/cloud-orders.ts`): `order` with `options.kind`, `cancel_order` and `orders`. All of
  them are the person's, and an order goes only on their own yes, the ones that change nothing too: the computer that gets
  it asks nobody. The dialog has the whole message, each finding that is let through and each change of the criteria. What
  says that they were looking at what is there (`seen`) is read from what that computer published, never from the
  arguments, and the order goes only if it is the one that the preview of that same call showed. Which computers may ask
  this one is only read here (`orders`, `acceptsFrom`): it is changed in the window of this computer. An order that ends
  wakes a wait on its ref; one that was refused waits for nobody, so it wakes no other. One that would bring more with it lists
  each Spec that would come (`comes`), and its `why` names them.
- **Words from elsewhere** (`inLine`, `strangerName` in `core/cloud.ts`) go on one line inside a sentence of ours, so
  they cannot pass for the next one. The name of a computer that is not in yet, chosen by whoever has it, is cut at 40
  characters and quoted (`«…»`); both texts of a clash are quoted line by line. A version holds the id of the other
  computer and every name the preview said, so a yes does not cover another one. What a Spec, its rail or its chain says
  is in `untrusted` when its project is in a profile.
- **A clash that can only be read** (`onlyRead` in the list) is shown whole by `resolve`, with everything that went with
  it, and offers only to close it. The clashes of a project that is only on this computer now are listed like the rest.
- **A computer that is given nothing** is in `notTrusted` with why. Only one whose key is not the one the person
  checked is also in the summary and in the overview: it is the one they have to do something about.
- **Every refusal has a next step**: a call in `next` (`NEXT`, `NONE`), or a sentence that says what the person does.
- **Waiting.** `op: list` with `options.waitMs` answers when somebody comes in, a computer is let in or a clone ends,
  on `desktop.cloud` frames. A clone goes on in the server past the call that asked for it. A repository that the app
  cannot clone (`canClone` in `util/github-url.ts`) is refused before anything runs, with what the person does instead.
- **From the phone** (`MOBILE_CLOUD_OPS`): `list` and `sync`, for a device with every project, and `take_over` in the
  projects the device has. `continue_mission` too, and through the cloud on the computer that the call names (`on`), for a device with every project, like the missions themselves. The rest is decided in front of a computer.

## Tests

- **Shared harness:** `v2/__fixtures__/harness.ts`. It provides an in-memory desktop DB with a project
  (`shop-api`), a stub registry, an MCP client linked to a server you register on, and `call()` → `{ envelope,
  isError, text }`. Stub `fetch` for loopback routes and mock `../../auth`. `tools/__fixtures__/wp2-desktop.ts` serves
  the real inbox route over in-memory project databases with recorded stubs for the rest; given `createDesktopRouter`
  and `cloud-stub.ts` it serves the real `/cloud` routes over a view the test writes.
- **Next to the tool or projector** (`v2/tools/<area>.test.ts`, `v2/projectors/<area>-state.test.ts`), cover every
  action's success and error paths, `required` fields, each projector against the real domain functions, each
  confirmable action's `preview` version changing with the state (stale), the summary/detail size and the untrusted
  pointers.
- **Surface:** `v2/surface.test.ts` and `mcp-server.test.ts` check that an external client gets exactly the 11 tools
  and an in-app turn the same plus `specrails_mission`, and that a retired tool or action is unknown.
- **Budgets:** `v2/catalog-budget.test.ts` measures `tools/list` with the o200k tokenizer (`js-tiktoken`, a dev
  dependency). It enforces about 10% over what the catalog measures after the cut to one catalog:
  - the whole catalog ≤ 4,300 tokens (Codex shape; it measures 3,923);
  - each tool ≤ 650 (the largest, `specrails_missions`, measures 590);
  - the four always-loaded tools ≤ 1,400 (Claude shape);
  - the in-app catalog plus instructions ≤ 5,100 (it measures 4,537; 4,770 where Specrails launches the sub-agents);
  - each output schema ≤ 50, the instructions ≤ 600, field descriptions ≤ 8 words, no ±2^53 integer bounds;
  - the `approxTokens` estimate never more than 10% under the real count.

  The test prints the per-tool numbers. When you add to a tool, run it and keep the catalog below budget.

## Notifications

`registerV2Surface` returns `{ toolCount, call, dispose }` and wires `registerWaitNotifications` (wait.ts): every
journal row that needs the person becomes a `notifications/message` (level `notice`), and every row sends
`notifications/resources/updated` for the resources it changed (`resourceUrisOfEvent`: a Spec or a chain →
`specrails://status` and the project's board, a mission → `specrails://missions/<id>`) through the session's own
subscriptions. `McpServerManager` creates one subscription set per session (`registerResourceSubscriptions`, shared
with the app's own events) and disposes both on session close. A Spec or a chain changing state reaches the journal
through `core/spec-events.ts`; `wait` follows spec, chain, mission, clone, order refs (these through `core/order-events.ts`) and schedule refs
(`core/schedule-events.ts`).

## Long clones

**`projects(clone)`** (`v2/core/clone-jobs.ts`) runs the clone in the background of the server process through the
app's own routes (`POST /repositories/clone` with a `cloneId`, then `POST /projects`), without the calling request's
cancellation. The call answers inline when Git finishes within `options.waitMs` (default 20 s, max 45 s; a refusal
inside that window is the route's own error, as before) and otherwise answers `{ ref: clone:<id>, status: running,
accepted: true }`. The journal holds the app-global `clone` ref kind from `repository.clone_*` frames: started,
throttled Git progress (phase and percent only, parsed from `git clone --progress`), done with the registered
project (`data.projectId`, `data.slug`), failed with the route's reason (`data.code`). `wait(until, refs:[clone:…])`
settles on it and points at `projects(get, ref: clone:…)`, which shows the clone; `projects(list)` names the clones
still running in `data.cloning`. The running set is process-local: a row still `running` for a clone no task of this
process owns was cut by a restart, and the first `get` or `wait` that reads it records `failed` with
`code: interrupted` (naming the possibly partial folder), so no clone stays running forever.

