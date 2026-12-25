# Architecture

How Specrails Desktop is built: its layers, data, request flow, how agent
work runs, and where each capability lives. For the decision behind the module
layout, read [modular architecture](modular-architecture.md); for a file index,
the generated [source map](source-map.md).

## The product in one paragraph

A mission (a conversation with an agent) defines an **Intent**. A fresh reader
marks what is unclear, the person agrees to it, and it is a **Spec**: acceptance
criteria (`C1`…), later amended only through amendments. One agent builds the
Spec, either **live** (the person is present in the mission) or **alone on a
rail** (a supervisor keeps it going within the Spec's rules). Core verifies the
work on the host, an independent reviewer reviews it, and Specrails delivers it
as a draft pull request. Specs can be chained. What needs the person shows in
the inbox.

Specrails Core does four things for Desktop: agent sessions, host
verification, execution slots and the rules inventory (Core 7, integration
contract `6.0`; `server/core-compat.ts`, `server/core-package.ts`).

## Layers

```
specrails-desktop/
├── server/        Express 5 + WebSocket + SQLite (TypeScript, CommonJS)
├── client/        React 19 + Vite + Tailwind v4 (TypeScript, ESM)
├── cli/           specrails-desktop CLI (TypeScript, CommonJS)
├── mcp-bridge/    stdio bridge for MCP clients
├── local-runner/  agent loop for OpenAI-compatible local engines
└── src-tauri/     Tauri v2 desktop shell (Rust) with the server as a sidecar
```

The client has its own `package.json`: run `npm install` at the root and in
`client/`. The server uses better-sqlite3, Express 5 and ws.

```bash
npm run dev          # server (4200) + client (4201)
npm run dev:desktop  # the desktop app as a separate staging app (4300/4301)
npm run build        # server, client, CLI
npm run typecheck
npm test
```

## Data

```
~/.specrails/
  desktop.sqlite        # project registry, app settings, missions and their ledger
  desktop.token         # API token (0600)
  sessions/<scope>/     # Core session journals (owned by Core)
  projects/<slug>/
    jobs.sqlite         # project database: AI calls, settings, Jira, audit, provenance
    specs/<id>/         # the Spec record (spec.json, spec.md) and what its build left
    worktrees/          # checkouts of Specs being built
    workspace/          # the card store (local-tickets.json) and project files
```

Full layout: [configuration](configuration.md#specrails). Nothing is written
inside the person's repositories except what a delivery commits. Migrations:
`server/db/migrations.ts` (the project database keeps its historical name
`jobs.sqlite`).

## Server

One Express process serves every registered project, bound to `127.0.0.1`.

```
Express (port 4200)
├── /api/*                   app-wide routes
├── /api/agent/*             missions and Core session hosts
├── /api/projects/:id/*      project routes
├── /api/mcp                 MCP (scoped token)
└── WebSocket                app events, /ws/terminal/:id, /ws/browser/:id
```

Route catalogue: [API reference](api-reference.md).

### Projects

`ProjectRegistry` (`server/project-registry.ts`) loads one `ProjectContext`
per project: its database, Jira sync, file summaries, browser capture, card
watcher, spending limit gates, agent actions audit, the trash purge and the
checkout release timer. Each piece of wiring lives in a
`server/project-context-*.ts` file.

The server listens before any project is loaded. A background warm-up loads
contexts, most recently used first, in short slices; a route for a project
not loaded yet loads it on demand. A project whose database cannot be opened
answers `503 project_unavailable`. `/api/health` reports `projectsWarming`.

Adding a project (`POST /api/projects`) records it with the detected providers
and creates its folder under `~/.specrails/projects/<slug>/`. Nothing is
installed into the repository.

### Main server areas

| Area | Where |
|---|---|
| Entry, mounts, WebSocket | `server/index.ts` |
| Auth | `server/auth.ts` |
| App database and settings | `server/desktop-db.ts` |
| Routes | `server/desktop-router*.ts`, `server/project-router*.ts` |
| Spec records, cards, chains | `server/modules/specs/` |
| Defining and building a Spec | `server/modules/harness/` |
| Checkouts and pull requests | `server/modules/delivery/` |
| Missions (agent chat) | `server/modules/missions/`, `server/modules/agents/` |
| Core agent sessions | `server/modules/agent-sessions/` |
| Inbox | `server/modules/inbox/` |
| Spending and limits | `server/modules/accounting/`, `server/modules/execution/` |
| Execution slots | `server/modules/execution-slots/` |
| Project rules inventory | `server/modules/project-rules/` |
| Providers | `server/providers/` |
| MCP | `server/mcp/` (v2 catalog in `server/mcp/v2/`) |
| Companion gateway | `server/mobile/` |
| Jira | `server/jira/`, `server/jira-router.ts` |
| Webhooks | `server/webhook-manager.ts`, `server/desktop-router-webhooks.ts` |
| Code explorer | `server/modules/code/` |
| Terminals, ports | `server/modules/terminals/` |
| Embedded browser | `server/modules/browser/` |
| Plugins | `server/plugin-manager.ts`, `server/plugins/`, `server/modules/tapflow/` |
| Diagnostics, crash notices | `server/modules/diagnostics/` |

Each module has a README with its rules.

## How agent work runs

- **Missions.** A mission turn runs in a Core agent session: one provider
  process per conversation that survives between turns, hosted by one Core
  session host per project (plus one for missions without a project). See
  [agent sessions](agent-sessions.md). While a mission only defines, it is
  read-only ([read-only missions](mission-read-only-policy.md)).
- **Defining.** The agent presents the whole Intent through `specrails_mission`
  (`intent`). A fresh reader (`harness/domain/intent-reader.ts`) marks it at
  once and the same call answers with its marks, which the agent settles
  (`harness/runtime/intent-reading.ts`); the person gets one card, with what
  only they can answer.
- **Building.** Starting a build (`/tickets/:id/build/start`, `live` or
  `alone`) cuts one checkout per repository of the Spec, on one branch, under
  `projects/<slug>/worktrees/`. The mission then works in that checkout with
  full access and asks Specrails for what it needs through
  `specrails_mission` (`decide`, `amend`, `prove`, `verify`, `deliver`,
  `stop`). Its first turn carries the Spec whole, and one `deliver` with the
  proofs and the decisions ends it: [what a build costs its
  agent](../../server/modules/harness/README.md#what-a-build-costs-its-agent).
- **Verification.** Desktop runs `specrails-core runtime verify --stdin` as a
  separate process (`harness/runtime/core-verification.ts`). Core classifies
  every command: passed, new, preexisting, flaky, environment, not run.
- **Review.** An independent reviewer runs in its own read-only Core session
  (`harness/runtime/review-service.ts`), with the diff handed over. In a delivery
  it reads while that same content is verified, and counts only if it passes.
- **Delivery.** In order: every criterion proved, verification passes, the
  review approves, then commit, push and a draft pull request whose text comes
  from the Spec (`harness/runtime/deliver-service.ts`). A repository with no
  remote keeps the commits on its local branch. Live, delivery waits for the
  person's yes.
- **Rails.** A Spec built alone is a rail. The supervisor
  (`harness/domain/supervisor.ts`, run every 15 s, and as soon as a rail is
  launched, by `harness/runtime/rail-ports.ts`) is code, not a model: it gives the agent
  its turns, warns and stops on the Spec's rules (time and spend, no progress,
  Specrails failures), holds rails while a spending limit is reached, and
  after delivery wakes the agent when the pull request's checks fail. What
  passes stops none: without a connection, a session, a plan or a service that
  answers, one tries now and then for all of them and the rest wait, without a
  place ([With nobody there](../../server/modules/harness/README.md#with-nobody-there)).
  Rails at once: `harness_rail_capacity` (default 2).
- **Chains.** A chain builds several saved Specs one after another, each with
  its own agent and gate, in one checkout and one branch, ending in one pull
  request (`specs/domain/spec-chain.ts`, `harness/runtime/chain-build.ts`).
- **After the end.** A day after a Spec is closed or discarded, its checkouts
  are removed when nothing else needs them; uncommitted work is first moved to
  a branch of its own (`harness/runtime/checkout-release.ts`).
- **What follows a Spec.** Every state change goes through
  `server/spec-state-effects.ts`: the linked Jira issue moves, webhooks fire,
  and processes the build started stop when it is closed or discarded.

## Client

```
client/src/
├── App.tsx                  routes and the app shell
├── components/              shell: sidebars, title bar, command palette, ui/
├── features/<capability>/   pages/, components/, hooks/, lib/ per capability
├── context/                 interface level, sidebar pins, board or mission mode
├── hooks/                   useDesktop, useProjectCache, useSharedWebSocket, …
├── lib/                     api.ts, places.ts, i18n.ts, layers.ts, …
└── locales/<lang>/          strings for the eight languages
```

- `App.tsx` mounts the shell unconditionally. The client reads its token from
  `/api/token`, then the project registry.
- `getApiBase()` (`lib/api.ts`) returns `/api/projects/<activeProjectId>` and
  throws when no project is active. All project calls go through it.
- On a project switch, `useProjectCache` shows the last known data at once and
  refreshes in the background; it never resets to empty.
- Where the person is lives in the URL (`lib/places.ts`): `?spec=`,
  `?mission=`, `?overlay=plugins|docs|analytics`. Router history is the Back /
  Forward history.
- Feature folders and their rules: [client features](../../client/src/features/README.md).

## Authentication

- A token is created on first run (`~/.specrails/desktop.token`, `0600`).
- `app.use('/api', requireAuth)` protects every `/api/*` route except
  `/api/health`, `/api/token` and `/api/docs`.
- The token travels as `Authorization: Bearer` or `X-Desktop-Token`; a
  WebSocket sends it as the subprotocol `desktop-token.<token>`.

## WebSocket

One connection carries all app events; terminals (`/ws/terminal/:id`) and
browser sessions (`/ws/browser/:id`) have their own sockets. Project events
carry `projectId`. On connect the server sends `desktop.projects`. A client
may send `{ type: 'subscribe', projectId }` to receive only one project's
events. Handlers compare `projectId` through a ref to avoid stale closures:

```tsx
const activeProjectIdRef = useRef(activeProjectId)
useEffect(() => { activeProjectIdRef.current = activeProjectId }, [activeProjectId])
if (msg.projectId && msg.projectId !== activeProjectIdRef.current) return
```

Event catalogue: [API reference › WebSocket](api-reference.md#websocket).

## Providers

Claude, Codex, Gemini and Kimi are registered adapters behind one
`ProviderAdapter` contract (`server/providers/`), plus local OpenAI-compatible
engines through `local-runner/`. Code never branches on the provider id. See
[adding a provider](adding-a-provider.md).

## Desktop shell

- `scripts/build-sidecar.mjs` packages the server; Tauri starts it and
  restarts it if it stops ([server recovery](server-recovery-and-diagnostics.md)).
- The window is frameless; `TitleBar.tsx` draws the title bar.
- Launched from Finder or the Dock, the server gets a minimal PATH;
  `server/path-resolver.ts` builds a usable one before anything is spawned.
- The app ships Node, Git and Core (`SPECRAILS_BUNDLED_RUNTIMES_PATH`,
  `SPECRAILS_BUNDLED_CORE_PATH`), so it runs without a system Node.

```bash
npm run dev:desktop      # development app
npm run build:desktop    # server + client + sidecar + tauri build
npm run generate-icons
```

Platform notes: [macOS](../platforms/macos.md), [Windows](../platforms/windows.md).

## Ports

| Port | Service |
|---|---|
| `4200` | Server (API and WebSocket), `127.0.0.1`, `--port` overrides it |
| `4201` | Vite dev client (proxies `/api` to 4200) |
| `4300` / `4301` | Development desktop app |
| `30100`–`32099` | Port blocks of Spec checkouts |

## Security

- Loopback-only bind; only the app's own pages may ask, by exact origin, and the
  rest get `403` ([configuration](configuration.md#authentication)).
- Every `/api` route and WebSocket upgrade needs the token.
- SQL is always parameterised.
- Missions that define are read-only; an agent cannot change a Spec's
  criteria, rules or its own permissions.
- Webhook URLs that resolve to private hosts are refused.

## See also

- [API reference](api-reference.md)
- [Configuration](configuration.md)
- [Operations runbook](operations-runbook.md)
- [Source boundaries](source-architecture.md)
- [Agent sessions](agent-sessions.md)
- [Adding a provider](adding-a-provider.md)
