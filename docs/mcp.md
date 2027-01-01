# The Specrails MCP server

Specrails Desktop can expose itself to **any MCP client** — Claude Code, Codex
or your own agent — as a local [Model Context Protocol](https://modelcontextprotocol.io)
server. A connected agent can do what the app does: read what waits for you,
define and build Specs, follow them without polling, read spend and change
settings — through one tool catalog with discoverable action schemas.

> **Just want to get going?** Run `specrails-desktop mcp connect --client claude`
> (or `--client codex`), or click **Settings ▸ MCP ▸ Connect**. It registers the
> bundled bridge in the client's own configuration, backs the file up first and
> checks the connection; see [Connecting a client](#connecting-a-client).
> MCP and all four permission tiers are on by default. Disable **Write**,
> **AI-spawn**, or **Destructive** there to restrict external clients. Existing
> disabled settings survive upgrades.

The MCP server is **on by default** and entirely local: it listens only on
loopback (`127.0.0.1`) and is authenticated by a token separate from the app's
master token, so nothing off your machine can reach it. You can switch it off
at any time in Settings — an explicit off stays off across upgrades.

## How work flows

A conversation (a mission) defines an **Intent**. With the person's yes it
becomes a **Spec**: acceptance criteria, each checkable or for the person to
judge. One agent builds the Spec, either **live** in that conversation or **alone on a
rail** with its rules (the machine it may use, keep the bar, a time and spend
limit, what only a person has, no progress, Specrails failure). The agent
records a proof per criterion, Specrails runs the verification on the host,
and **delivering** goes through a gate: every criterion proved, verification
passing and an independent review, then the commit, the push and a draft pull
request written from the Spec. Saved Specs can be put in order as a **chain**,
built one after another on one branch.

## The tools

Every client gets the same catalog of **11 tools** (about 4k tokens). Claude
Code loads the four everyday ones up front (`overview`, `inbox`, `wait`,
`specs`).

| Tool | What it manages |
|---|---|
| `specrails_overview` | What needs you, what is being built, spend today; one project's Specs, rails and chains |
| `specrails_inbox` | What waits for the person (`list`, `open`, `snooze`, `done`, `act` an offer) |
| `specrails_wait` | Blocks until a Spec, a chain, a mission or a clone changes (`until`), or pages the journal (`events`) |
| `specrails_projects` | Projects and their repositories: add, clone, select, reorder, samples; cloud profiles (`profiles`) |
| `specrails_specs` | The cards (list, get, search, create, edit, trash, attachments) and, with `record`, the Spec itself |
| `specrails_missions` | Agent conversations: create, send, queue, cards, attachments, sub-agents, cost |
| `specrails_insights` | Spend, analytics, subscription usage, provider quotas, what-if pricing, spend limits, machine resources |
| `specrails_settings` | App and project settings by section |
| `specrails_providers` | AI providers, their models and runtimes |
| `specrails_integrations` | Code and Git reads, webhooks, the phone gateway |
| `specrails_system` | Health, help and guide topics, problems, updates, background processes, terminals |

**A Spec through `specrails_specs(record)`.** Without `options.op` it reads the
Spec (criteria, decisions, amendments, proofs, review findings, rules, state).
With `options.op` it takes the person's yes to an Intent (`agree`, with what
follows: `live`, `alone` or `save`), takes it back (`undo`) and reads its
sketch (`sketch`); changes it: `edit`, `item`, `accept`, `dismiss`, `check`
(have it read), `auto_check`, `ask_agent` (leave something to the agent of its
mission), `define_later` (have what comes after it defined too, as the next steps
of a plan), `save`, `decide`, `filled_in` (what was left empty for the person to
give is in its place), `amend`, `answer` (an amendment the agent asked
for), `rule`, `discard`, `restore`, `close`; builds and delivers it: `state`,
`start` (`mode` live or alone), `verify`, `deliver`, `review`, `take_back`; and
reads or changes the project's Specs: `summaries`, `rails`, `chains`, `chain`,
`agree_chain`, `undo_chain`, `launch_chain`, `hold_chain`, `dissolve_chain`.
An assistant asks the person before it agrees for them. `history`
says what changed in it, by whom, and what it said each time; `bring_back`,
`forget_version` and `clear_history` are always confirmed. Changing a Spec is
the person's: the agent of a mission can read through `record`, and every
write is refused for it.

**Limits.** `specrails_insights(limits)` reads the spend limits of the app and
of a project; `limits_set` changes them (through the `budget` settings
section). While a limit is reached, no Spec is built alone and no chain
launches: those calls answer `budget_exceeded` with the limit and what the
person can do, and rails already working wait (`paused-limit`).

**Cloud profiles.** They are switched off by default
([how to turn them on](internals/configuration.md)); Settings ▸ Profiles only
appears with them on. A project is only on this computer unless you sign in and
put it in a cloud profile; its Specs, chains, missions and settings then stay in step
between your computers, end-to-end encrypted. `specrails_projects(profiles)`
does with `options.op` everything Settings ▸ Profiles does: `list` (the
default), `sync`, `use`, `create`, `rename`, `delete`, `share`, `open`,
`leave`, `remove`, `resolve`, `take_over`, `continue_mission`,
`start_mission`, `send_mission`, `order`,
`orders`, `cancel_order`, `sign_in`,
`sign_out`, `confirm`, `approve`, `compare`, `rename_computer`, `remove_computer`,
`phone_notices`, `test_notice`,
`change_keys`, `go_on_without`, `write_over`, `recovery_create`,
`recovery_use` and `delete_account`. What stays with you:

- **Your own yes.** `approve`, `confirm`, `compare`, `change_keys`,
  `go_on_without`, `write_over`, `order`, `recovery_create`, `recovery_use`,
  `take_over`, `remove`, `delete`, `remove_computer`, `delete_account` and a forced `sign_out`
  run only when you agree in a dialog of your client, never on the agent's word
  that you did, whatever `mcp_confirm_in_client` says about the other
  confirmations. A client that shows no dialogs tells you where to do it in
  Specrails.
- **Deleting the account** takes your GitHub name, typed by you. Everything the cloud
  keeps is deleted for all your computers and phones, and it cannot be undone; what is
  on each computer stays there. The daily copies of the server take up to about five
  weeks to forget it.
- **Signing in** is yours: the agent gives you an address to open in the
  browser of this computer.
- **Letting a computer or a phone in.** Both show letters, and you type the ones
  you read on the *other* one. The agent is never told the letters of this computer:
  comparing them is what shows that nobody is in between.
- **The recovery code** never enters the conversation. It is written to a new
  private file you name, outside any project or repository, and read from one.
- **One computer at a time builds a Spec or a chain.** What another one is
  building says so, with its name, and can only be read here until you have it
  taken over: that computer stops, and what it had not published stays there. A
  Spec of a chain comes with the whole chain, and you are asked about the chain.
- **A mission is on one computer at a time.** On the others it can be read,
  renamed, archived, deleted and forked, and says which one has it.
  `continue_mission` goes on with it on this one, together with a Spec that is
  being built in it; you are asked first when there is one, or while its agent is
  working on the other, and nothing comes that you were not told of. While the
  other is at work in it, it cannot be archived, unless that computer has not been
  seen for a while.
- **You choose the computer.** `start_mission` begins a mission on another of your
  computers with `options.computer` and `options.text`, and `send_mission` has
  another one go on with a mission. That one must accept orders from this one.
- **Asking another computer** for something (`order`: build, stop, answer,
  deliver or discard a Spec, launch or hold a chain, write in a mission) is done
  there, and only if you turned on, in the window of that computer, that it
  accepts orders from this one. No client can turn that on.
- **Notices on your phone** while Companion is closed are turned on in Companion, on
  the phone: its browser asks for a tap there. From a client, `phone_notices` says
  whether this computer sends them to that phone and `test_notice` sends one now; `list`
  shows how the last one went.
- **A change made on two computers** comes with both texts; you choose.

**What every answer carries.**

- **Short server instructions** at `initialize`: start with
  `specrails_overview(app)`, use refs (`spec:<project>/<id>`,
  `chain:<project>/<id>`, `mission:<id>`, `inbox:<id>`), wait instead of
  polling, prefer the recommended offer, the confirmation protocol, language
  and untrusted fields.
- **Decision-ready answers.** Specs, chains, missions and inbox items carry
  their state: status, why they wait, the legal next moves (offers) and the
  recommended one.
- **Choices you answer from the keyboard.** Every decision reaches you as a
  short menu: each option has a label of at most five words and one line on
  what happens if you pick it, the recommended one comes first and the last is
  always "Something else — write it". A client that can show a form gets one
  from Specrails inside the call for key decisions (an amendment, a delivery, a
  mission card). An option that needs your yes still asks for it.
  `desktop_settings.mcp_choices_in_client = 'off'` keeps choices in the chat
  (`mcp_confirm_in_client` does the same for confirmations).
- **Waiting without polling.** `specrails_wait(until, refs)` blocks up to 45
  seconds and returns what changed; the agent calls it again with the cursor.
- **Confirmations bound to what you saw.** Deliveries, deletions and other
  irreversible or external actions always ask. Work that costs money asks when
  its forecast is above **Ask before spending** (Settings ▸ MCP, default
  $0.50). The agent shows you a preview; its confirmation token only works for
  that exact action and expires if the state changes.
- **Your language.** Summaries, reasons and previews come back in the language
  you speak to the agent (en, es, fr, de, pt, it, zh, ja).

**Prompts** (slash commands in Claude Code, for example
`/mcp__specrails__start-my-day`; prompts in Codex):

| Prompt | What it does |
|---|---|
| `start-my-day` | What needs you, what is being built and what it costs, one proposal per item |
| `review-waiting` | Amendments, deliveries and stopped Specs waiting for you, one at a time |
| `why-stopped` | Why a Spec stopped or cannot be delivered, and one next step |
| `build-alone` | Start a saved Spec on a rail with its rules, then report when it is delivered or stops |
| `launch-chain` | Put saved Specs in order as a chain, launch it after your yes and follow it |
| `spend` | Spend, subscription usage and limits in plain words |

Short guide topics are resources (`specrails://guide/<topic>`) and
`specrails_system(help, topic)`. The full tool and action reference, generated
from the catalog, is in [the agent page](agents/mcp.md#catalog-reference). A
tool or action that is not in the catalog is unknown: there are no hidden
aliases.

### In-app agents

The app's own mission agents get the same 11 tools plus the first-party
`specrails_mission`: `plan` (the agent's plan in its mission),
`acknowledge_updates` / `acknowledge_inputs`, `subagent_*` (when Specrails
launches the mission's sub-agents), and the agent's own Spec: `intent` (define
it, whole; a big one as a `plan` with its `steps`), `spec` (what is left), `decide`,
`amend`, `prove`, `review` (the independent review starts while the work is still
being tried), `verify`, `deliver`, `stop`. All tools load up front except
`specrails_providers`, which stays deferred so the client's tool search stays
on. The server instructions are a shorter in-app version: whether the person is
present (live or alone) governs the agent; see *Confirmations* below.

- **Manual.** The agent's operator guide is read with
  `specrails_system(help, topic:"<id>")`; help is read tier, so the agent can
  always call it.
- **Background processes.** `specrails_system(background, op:"start",
  options:{command, confirmed:true, repositoryId?, cwd?})` starts a dev server
  or watcher after the person approved that exact command (Autonomous; while
  the conversation builds its own Spec it runs in that Spec's checkout and is
  allowed below Autonomous). For an in-app agent `list`, `logs` and `kill` only
  see its own conversation's processes.
- **Limits.** `specrails_missions(update)` cannot change the provider, model,
  effort or pin of a mission from an in-app agent, and the agent cannot change
  a Spec or its rules through `specrails_specs(record)`. In cloud profiles it reads,
  syncs, creates, names and shows them; the rest is the person's, and taking a Spec over
  needs their yes.

### Resources

Read-only state is also exposed as MCP **resources**:

- `specrails://guide` — the complete platform guide (the topic index plus every topic).
- `specrails://status` — what `specrails_overview(app)` answers.
- `specrails://projects` — all registered projects.
- `specrails://projects/{projectId}` — a single project.
- `specrails://projects/{projectId}/board` — what `specrails_overview(project)` answers (listed per project).
- `specrails://missions/{conversationId}` — what `specrails_missions(get)` answers.

Clients can `resources/subscribe` to any of them. The app's own events that
change a resource (a Spec or a chain moving, card changes, the inbox, mission
activity, the cloud profiles) send `notifications/resources/updated`, debounced to at most one per
resource per second; high-volume stream frames never notify on their own.

## The four permission tiers

Every action declares one tier. The server refuses an action whose tier is not
enabled, and the refusal **names the tier the user must turn on** so the agent
can relay it rather than retrying blindly. The tiers are **on by default and
opt-out** — read is always on; untick any of the other three in
**Settings ▸ MCP** to restrict clients:

| Tier | Default | What it allows |
|---|---|---|
| **Read** | Always on | Queries and resources (list Specs, read spend, a Spec's state) |
| **Write** | On | Mutating but non-destructive: create and edit cards, change settings, shape an Intent |
| **AI-spawn** | On | Actions that start an AI and **cost money**: build a Spec, verify, deliver, launch a chain, send a mission a message |
| **Destructive** | On | Delete data, kill processes, or change an external system (e.g. unregister a project, take a delivery back) |

A client you only half-trust can be dropped to read-only with three unticks,
and **destructive and cost-incurring actions can be withheld independently**.
A tool's tier is per action — `specrails_specs(list)` is read while
`specrails_specs(purge)` is destructive.

**Explicit confirmation.** An irreversible, external or costly call from an
external client answers `confirmation_required` with a preview and a
`confirmToken`; the client resends with `confirm:<token>` after the person
agreed. With `dryRun: true` nothing executes. The in-app agent: read, write and
costly actions run in both modes; a destructive one answers
`confirmation_required` in a live mission and runs only when it is resent after
the person wrote in the conversation; a turn of a Spec built alone (a rail)
never gets one.

## Setting it up

It is already running — the app persists `mcp_enabled` as on and serves
`/api/mcp` from the first launch, and the scoped token is minted at boot so the
bridge finds it immediately.

1. Open the app and go to **Settings ▸ MCP**, or run
   `specrails-desktop mcp connect --client claude|codex` from a terminal.
2. Review the permission tiers (**Write** / **AI-spawn** / **Destructive**).
   Untick the ones you don't want an external client to have; untick all three
   to keep the agent read-only.
3. Click **Connect** next to Claude Code or Codex. For other clients, click
   **Copy client config**, or **Copy token** if your client needs the raw token
   (for the direct-HTTP path below).
4. Set **Ask before spending**: the amount above which a connected AI must ask
   you before it starts paid work (default $0.50). Deliveries, pull requests and
   deletions always ask, whatever the amount.

Toggling the enable switch off tears down all open MCP sessions immediately;
toggling it back on boots the transport again — no app restart either way.

## Connecting a client

### One command for Claude Code and Codex

```bash
specrails-desktop mcp connect --client claude     # or codex, or all
specrails-desktop mcp status                      # installed clients and their state
specrails-desktop mcp disconnect --client codex
```

**Settings ▸ MCP ▸ Connect** does the same with one click. Specrails must be
running. Connect:

- writes only the `specrails` entry: Claude Code `~/.claude.json` (or
  `.mcp.json` with `--scope project`); Codex `~/.codex/config.toml` (or
  `.codex/config.toml`), including `tool_timeout_sec = 90` so a 45-second
  `specrails_wait` fits;
- backs the file up first (`<file>.bak-specrails-<time>`), keeps every other
  server, key and comment, and never resets a file it cannot read;
- writes no token anywhere — the bridge reads `~/.specrails/mcp.token` itself;
- does nothing when the entry is already current, so it is safe to repeat (run
  it again after moving the app);
- checks the connection the way the client will (`initialize`, `tools/list`,
  `specrails_overview(app)`) and prints the tool count.

`--dry-run` shows the change without writing it. A `specrails` entry that
belongs to something else is never replaced unless you pass `--force` (the
app asks first). Then start a new Claude Code or Codex session.

For other clients, use one of the two options below.

### Option A — the stdio bridge `specrails-mcp` (recommended)

Most MCP clients (Claude Desktop, Claude Code, Cursor) speak MCP over **stdio**:
they launch a command and talk to it on stdin/stdout. Specrails ships a tiny
relay, **`specrails-mcp`**, bundled with the app. It transparently forwards MCP
stdio from your client to the embedded HTTP server on loopback — and it reads
the scoped token from `~/.specrails/mcp.token` **locally**, so the token never
appears in your client's config file.

Use **Copy client config** as a starting point. Some versions return only
`specrails-mcp`, which may not be on PATH. Follow the linked agent runbook for path discovery and client-specific
registration; no token belongs in the stdio configuration.

### For agents only — Claude and Codex

Follow the [agent connection runbook](agents/mcp.md)
for executable discovery, client-specific registration, real read-only verification
and troubleshooting. It distinguishes saved configuration, bridge connectivity
and tools available in the current conversation.

### Option B — the direct HTTP URL (remote-HTTP clients)

Clients that speak MCP's **streamable-HTTP** transport directly can skip the
bridge and connect to:

```
http://127.0.0.1:4200/api/mcp
```

with the scoped token in either header form (both are accepted):

```
Authorization: Bearer <your mcp token>
X-Desktop-Token: <your mcp token>
```

Get the token from **Settings ▸ MCP ▸ Copy token** (or read
`~/.specrails/mcp.token`). The endpoint is **loopback-only** — it rejects any
request that doesn't originate from `127.0.0.1`, so this path is for local
HTTP-capable clients, not for exposing Specrails on a network. (`4200` is the
default app port; if you've changed it, the panel's config reflects the real
one.)

## Security model

- **A scoped token, not the master token.** The MCP surface is authenticated by
  its own token at `~/.specrails/mcp.token` (mode `0600`), completely separate
  from the app's all-powerful master token (`~/.specrails/desktop.token`). The
  master token grants terminals (shell), arbitrary AI-CLI spawns, and project
  admin; handing that to a third-party MCP client would be a security smell. The
  scoped token only reaches the four tiered surfaces above. You can rotate it
  any time with **Regenerate token** in Settings — the old token stops working
  immediately.
- **Loopback only.** Both the transport (`/api/mcp`) and the admin control plane
  (`/api/mcp-admin`) require the request to come from `127.0.0.1`. There is no
  network ingress; an MCP client must run on the same machine.
- **Tiers, not blanket access.** Even with a valid token, an agent can only do
  what the enabled tiers allow. All four are on by default so a fresh install
  works out of the box; high-risk actions can be withheld per tier at any time.
- **Loopback is not identity.** The scoped MCP token identifies an external local
  client; it cannot impersonate the embedded Agent Mode by adding tier, project,
  or conversation headers. For each Agent Mode turn, Specrails mints a private,
  short-lived capability bound server-side to that conversation, pinned project,
  and mode (live or alone), transports it through an app-owned `0600` file, and
  revokes it when the turn ends.
- **Mission agents are read-only.** In the app's own agent chat, the AI CLI
  starts with its native read-only boundary. Claude gets no file-writing or
  shell tools, Codex runs in its read-only sandbox, Gemini runs in plan mode, and
  local engines use the runner's read-only tools. Changes reach your projects
  only through these MCP tools and the Specs they build. Kimi has no native
  read-only mode, so Kimi missions keep their previous permissions. MCP servers
  you add yourself keep their own behaviour.
- **The app must be running.** The MCP server is embedded in the desktop app's
  process — there is no standalone daemon. The Tauri shell keeps it alive even
  when you close the main window: closing the window **minimizes to the system
  tray / menu bar** and leaves the embedded server running, so your MCP client
  stays connected. The server stops only when you quit the app: **Exit** in the
  tray menu, or **Quit** in the app's menu or the Dock on a Mac. While something
  is running, it asks first. If the app isn't running, the bridge tells you to
  start it.

## Limitations — what is *not* exposed

The catalog deliberately leaves the highest-risk execution vectors out. None
of these are reachable by an external MCP client authenticated
only with the scoped MCP token:

- **Raw terminal shell execution.** The built-in terminal panel is not exposed
  to external MCP clients. Starting a background process
  (`specrails_system(background, op:"start")`) is a private Agent Mode path: it
  requires a live server-minted capability, Autonomous permission (or a
  conversation building its own Spec), and explicit
  confirmation for the exact command; an external client's `start` is refused.
  Supplying legacy context headers or enabling the external Destructive tier
  does not grant access to that path.
- **Browser capture.** No browser navigation / screenshot / capture tool.
- **In-app file write.** The code explorer is **read-only** over MCP — there is
  no source-file overwrite tool (`code_write_file`). An agent can read files and
  AI-generated summaries, but cannot edit your code directly through MCP. (An
  agent building a Spec still writes code in that Spec's checkout, gated behind
  the AI-spawn tier, but there is no direct file-overwrite tool.)
- **The prerequisite installer.** The `uv`/remote-script prerequisite installer
  is not exposed, so an agent cannot trigger remote-script installs.
- The global Claude marketplace / `~/.claude/settings.json` mutation is also
  out of scope.

These boundaries are intentional and may be revisited in a later version.

## External MCP servers for the mission agent

**Security note:** mission turns run without per-tool approval prompts, and
external tools are outside the Specrails permission tiers (those govern only
`specrails_*` tools). Enable only servers you trust. Kill switch:
`SPECRAILS_EXTERNAL_MCP=false`.

## Troubleshooting

**Start with the doctor.** `specrails-desktop mcp doctor` checks the whole
chain and prints a fix for each problem: the app answers on the port, MCP is
on, the token file is present, private and the one the app accepts (its value
is never printed), the bridge script and the Node that runs it (version, and a
warning for a versioned Homebrew Cellar or nvm path that breaks on upgrade),
each client's `specrails` entry (Claude Code user/local/project, Codex
user/project; wrong port, missing paths, another install, a foreign entry),
and one real stdio round trip with the versions (app, protocol, tool
count). It only reads; `--json` prints the report, `--no-verify` skips the
round trip, `--port` checks another port.

**It worked until I upgraded Node** — an entry written from a source checkout
used to point at one installed Node version (for example
`/opt/homebrew/Cellar/node/25.2.1/bin/node`). Run `specrails-desktop mcp
connect` again: it now registers a link that survives upgrades
(`/opt/homebrew/bin/node`, `/opt/homebrew/opt/node@22/bin/node`) or the app's
bundled runtime, and warns when it can only find a versioned path.

**My client can't connect / "app is not running"** — start the Specrails
Desktop app. The MCP server is embedded in the app process; it isn't a separate
daemon. If the window is hidden, the app is still running in the tray/menu bar —
look for the Specrails icon there. Only quitting the app stops the server.

**Every tool is refused with a "permission tier" message** — the action needs a
tier you haven't enabled. Open **Settings ▸ MCP** and turn on **Write** /
**AI-spawn** / **Destructive** as appropriate. Read-only actions work with no
extra tiers.

**`401 Unauthorized: invalid MCP token`** (direct-HTTP path) — the bearer token
is wrong or stale. Re-copy it from **Settings ▸ MCP ▸ Copy token**, or
**Regenerate token** and update your client. The stdio bridge reads the current token locally; check the OS user and
token-file access if it also reports an authentication failure.

**The agent assumed a Spec was delivered but it wasn't** — building a Spec alone
returns its ref, not a result. The agent must call `specrails_wait(until)` with
that ref to get the real outcome. This is documented in the `waiting-and-events`
guide topic (`specrails_system(help, topic:"waiting-and-events")`); point the
agent at it.

**Connection refused on `:4200`** — that's the default app port. If you changed
the port in Settings, use the URL from **Copy client config**, which reflects
the real port. Set `SPECRAILS_MCP_PORT` in the bridge environment for a custom port;
it defaults to `4200` and does not discover arbitrary ports automatically.

## See also

- [Creating specs](creating-specs.md) — Intents, Specs and their criteria, all reachable via `specrails_specs(record)`.
- [Tracking cost](tracking-cost.md) — the spend an agent reads via `specrails_insights`.
- [Customising the app](customizing.md) — other settings, including the spend limits the AI-spawn work respects.
