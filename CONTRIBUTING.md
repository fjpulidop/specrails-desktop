# Contributing to specrails-desktop

Thank you for your interest in contributing to specrails-desktop. This document covers how to set up a development environment, run tests, and submit changes.

## Prerequisites

- **Node.js** >= 20.19.0 (declared in `package.json` engines). CI runs Node 22.22.3; the Vite client needs 22.12+ on Node 22 and later.
- **npm** 9+
- **claude** CLI on your PATH ([Claude Code](https://claude.com/claude-code)) — needed to run agents against a real provider
- **codex**, **gemini** or **kimi** CLI on your PATH (optional) — the other registered providers; needed only to test their paths. See [docs/codex.md](docs/codex.md) and [docs/internals/adding-a-provider.md](docs/internals/adding-a-provider.md).
- **OS:** macOS, Linux, or Windows 10/11 (1809+). The app is cross-platform; the desktop build ships as `.dmg` (macOS) and `.exe` (Windows, NSIS). See [docs/platforms/windows.md](docs/platforms/windows.md) for Windows-specific notes.

## Local Setup

```bash
git clone https://github.com/fjpulidop/specrails-desktop.git
cd specrails-desktop

# Install server + CLI dependencies
npm install

# Install client dependencies (separate node_modules tree)
cd client && npm install && cd ..
```

> **Note:** This repo has two separate `node_modules` trees — one at the root (server + CLI) and one inside `client/` (Vite + React). Both installs are required. If you see `sh: tsc: command not found` during `npm run build`, one of them is missing.

The browser that a mission opens comes only with the installed app. From the sources, run `npx playwright install chromium` once.

### Git hooks

Enable the repo's git hooks so a secret scan runs before every commit (it mirrors the gitleaks gate CI enforces) plus a commit-message helper:

```bash
git config core.hooksPath .githooks
```

This wires up `.githooks/pre-commit` (staged-file secret scan) and `.githooks/prepare-commit-msg`. Do this once after cloning to avoid pushing secrets that CI will reject.

## Project Structure

```
specrails-desktop/
├── cli/          # CLI bridge (specrails-desktop command)
├── client/       # Web UI (Vite + React + Tailwind v4)
├── server/       # Express server (API + WebSocket + SQLite)
├── mcp-bridge/   # stdio bridge for external MCP clients
├── local-runner/ # Agent runner for local OpenAI-compatible engines
├── src-tauri/    # Tauri v2 desktop shell (Rust host + bundling)
├── docs/         # User guide (docs/guide/<lang>/), user docs and internals
├── AGENTS.md     # Shared contributor/AI working guide (feature map, invariants)
├── CLAUDE.md     # Claude Code entry point; imports AGENTS.md
└── CONTRIBUTING.md
```

> The desktop app is built with [Tauri v2](https://tauri.app). Most PRs don't touch it; if you do, `npm run dev:desktop` runs the desktop build in dev and `npm run build:desktop` produces a bundle.

## Running Locally

```bash
npm run dev          # Start server (4200) + client (4201) concurrently
npm run dev:server   # Server only with tsx watch
npm run dev:client   # Vite dev client only
```

The client (port 4201) proxies all `/api` and `/hooks` requests to the server (port 4200). Access the dashboard at `http://localhost:4201` in development. The server answers only the app's own pages, and a server run from its sources counts this client as one: with other ports, give both processes the same `SPECRAILS_DEV_CLIENT_PORT`.

`npm run dev:desktop` starts the desktop shell as **Specrails Staging**, with its own
identifier, DEV icon and ports (server 4300, client 4301; override them with
`SPECRAILS_DEV_SERVER_PORT` and `SPECRAILS_DEV_CLIENT_PORT`). By default it opens
your projects from `~/.specrails`, so quit the installed Specrails first: only one
server may use that data. To keep the installed app open, use
`npm run dev:desktop -- --isolated`, which starts an empty environment in
`~/.specrails-dev`. Add `--core` to run your local `../specrails-core` build
(or `--core <path>` for another checkout) instead of the bundled Core. See
[configuration](docs/internals/configuration.md#development-build-next-to-the-installed-app).

## Running Tests

```bash
npm test             # Run vitest (server + CLI tests), then the core-compat contract check
npm run test:watch   # Vitest in watch mode
```

`npm test` runs `vitest run` and then `tsx scripts/check-core-compat.ts`, which checks the installed specrails-core's integration contract against what Desktop expects (it exits 0 if no Core is found locally).

Run a single file:

```bash
npx vitest run server/db.test.ts
```

Tests use `:memory:` SQLite databases. No cleanup or external services required.

## Coverage

**Coverage is a hard CI gate — PRs below threshold are blocked.** Mirror the CI checks locally before pushing:

```bash
npm run test:coverage              # server + CLI coverage
cd client && npm run test:coverage # client coverage
```

Enforced thresholds:

| Scope  | Lines | Functions | Statements | Branches |
|--------|-------|-----------|------------|----------|
| Global | 70%   | 70%       | 70%        | —        |
| Server | 80%   | 80%       | 80%        | 70%      |
| Client | 80%   | 70%       | 80%        | —        |
| Local runner | 80% | 80%     | 80%        | —        |

If a change drops coverage below these, add tests until every threshold passes — never lower the thresholds.

You can reproduce the full CI run with one command:

```bash
npm run ci   # typecheck, Core compatibility, script tests, both coverage gates, build, package check
```

## TypeScript Check

```bash
npm run typecheck    # Server, CLI, MCP bridge, local runner and client
```

The server, CLI, MCP bridge, local runner and client have separate TypeScript configurations; typecheck runs all of them. CI blocks on any TypeScript error.

## Making Changes

1. Fork the repository and create a branch from `staging` (see [Branches and releases](#branches-and-releases)).
2. Make your changes. Keep PRs small and focused — one concern per PR.
3. Run `npm run typecheck` — fix any TypeScript errors.
4. Run `npm test` — all tests must pass.
5. Run `npm run test:coverage` (and `cd client && npm run test:coverage`) — every threshold must pass.
6. Run `npm run build` — verify there are no build errors.

Tip: `npm run ci` runs all of these in one shot.

## Conventions

- **File naming:** kebab-case for server/CLI files, PascalCase for React components
- **No magic strings:** use constants or enums
- **No `any`** unless genuinely unavoidable
- **API calls in client:** always use `getApiBase()` from `lib/api.ts`, never hardcode `/api/...`
- **State per project:** never use module-level caches that could bleed between projects — use `useProjectCache` or per-project Maps in refs
- **WS handlers:** always filter `msg.projectId` against active project via ref, not stale closure
- **User guide:** a visible behaviour change updates `docs/guide/en/` and the same page in the other seven locales (same headings and `{#anchor}`s); the client `src/lib/__tests__/help-topics.test.ts` checks that in-app help anchors resolve in every locale, that links between pages work and that every locale has the same pages, headings and links. What a page outside `cloud/` says of cloud profiles goes in a line of its own (a paragraph, an item, a row) that links to that section: while the feature is off the app shows neither, so the rest of the page has to be true without them. It is the only user guide: specrails.dev imports it (in specrails-web, `npm run docs:sync -- --desktop-source <this checkout>`), so keep it short, name files in links (`../<section>/<n>-<page>.md`) and never rename a page
- **Texts:** each thing has one name in each language, the same in the app and in the guide (`client/src/lib/__tests__/glossary.test.ts` keeps them). Type a plain space before the marks that French sets apart (`: ; ? !`, `« »`) and before the `%` of the languages that write one: `client/src/lib/marks.ts` shows one where a line cannot break

## API changes and deprecations

The local HTTP API (`/api/**`) is versioned. Every response carries `X-Specrails-Api-Version`, and `GET /api/meta` reports the API, app, Core and contract versions. The full policy is in [the API reference](docs/internals/api-reference.md#versioning-and-deprecation-policy). In short:

- **Additive changes** (new routes, optional request fields, new response fields) keep the version.
- **Breaking changes** (removing/renaming a route or field, changing a type or meaning, stricter validation, a changed WebSocket event) bump `API_VERSION` in `server/api-version.ts`, use a `feat!`/`fix!` commit with a `BREAKING CHANGE:` footer, and are only allowed after the deprecation period.
- **Deprecations** keep the old route or field working for **at least two minor releases**. The PR that deprecates something adds a row to the deprecation ledger in the API reference and a `DEPRECATED:` paragraph to its commit body. Before the release PR is merged, the maintainer adds a `### Deprecations` subsection listing it to that release's `CHANGELOG.md` entry (release-please regenerates its PR on every push to `main`, so this is the last edit before merge).

## Commit Convention

This project uses [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add spec history export
fix: correct websocket reconnect timeout
docs: update CLI reference
chore: bump vitest to latest
refactor: extract metrics aggregation
```

Commit prefixes affect automated versioning: `feat:` → minor bump, `fix:` → patch bump, `feat!:` → major bump.

Breaking changes must be flagged with `!` or a `BREAKING CHANGE:` footer:

```
feat!: change WebSocket message protocol format
```

## Submitting a Pull Request

- Target the `staging` branch.
- Write a clear PR description: what problem does it solve, how was it tested.
- CI must pass before merge: among others a **gitleaks** secret scan, **typecheck**, **tests**, the **coverage gates** (server + client) and native smoke checks. The coverage gate is the most common contributor PR failure — run it locally first.
- One approving review required.
- Tag your PR with the appropriate label (`feat`, `fix`, `docs`, `chore`).

## Branches and releases

Work lands on `staging`; `main` holds what has been released.

- Every push to `staging` opens, or refreshes, one pull request **«chore: promote staging to main»** listing the unreleased commits by type (`.github/workflows/staging-promotion.yml`, `scripts/staging-promotion.mjs`). A pull request opened by the workflow starts CI on the next push to `staging`.
- Release on demand: merge that pull request with a **merge commit** (not squash or rebase), so release-please sees every conventional commit; then merge the release pull request release-please opens on `main`.
- Each push to `main` brings it back into `staging` automatically (fast-forward, or a merge commit). A conflicting change is never forced: the workflow opens a `main → staging` pull request to resolve it.
- Before promoting Desktop, make sure the bundled Core is the one the release needs: `node scripts/bump-bundled-core.mjs <version>` on `staging` (see [Core runtime updates](docs/internals/core-runtime-updates.md)).

## Testing Guidelines

- Write tests for all critical paths
- Use real SQLite `:memory:` databases — do not mock the database
- Server-side tests sit next to the source they cover (`server/**/*.test.ts`) or in a module's `__tests__/` folder
- Client-side tests match `client/src/**/*.test.ts` or `*.test.tsx` — colocated next to the source they cover, or under a `__tests__/` folder

```typescript
// Good: real in-memory DB
const db = initDb(':memory:')

// Bad: mock
vi.mock('./db')
```

## Reporting Issues

Use [GitHub Issues](https://github.com/fjpulidop/specrails-desktop/issues). Include:
- Your OS and Node.js version
- The command you ran
- The full error output or screenshot

**Found a security vulnerability?** Do not open a public issue — follow the disclosure process in [SECURITY.md](SECURITY.md).

## Code of Conduct

By participating in this project you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions will be licensed under the project's [Functional Source License (FSL-1.1-MIT)](LICENSE).
