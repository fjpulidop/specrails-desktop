# Specrails Desktop

[![CI](https://github.com/fjpulidop/specrails-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/fjpulidop/specrails-desktop/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/specrails-desktop.svg)](https://www.npmjs.com/package/specrails-desktop)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/license-FSL--1.1--MIT-blue.svg)](LICENSE)

Specrails Desktop is a local application that turns what you want into reviewed, delivered changes. You say what you want in a mission; an agent looks at your project and presents an **Intent** on one card; you say yes once, and it becomes a **Spec**: a short description with acceptance criteria. One agent then builds the Spec, either **live** with you present or **alone on a rail**, where a supervisor keeps it going within the Spec's rules. Specrails verifies the work on your machine, has it reviewed and delivers it as a pull request.

[specrails-core](https://github.com/fjpulidop/specrails-core) supplies agent sessions, verification on the host, execution slots and the project rules inventory. Desktop adds the interface, the Specs, the supervisor, delivery, history and project management.

This README describes the current source tree. Published packages do not include unmerged changes; check the [release notes](https://github.com/fjpulidop/specrails-desktop/releases) for your installed version.

## Start using Specrails

Choose one way to run the app. The native application and the npm server both use the local backend; do not start them together on the same port.

### Native application

Get an installer from the [official releases](https://github.com/fjpulidop/specrails-desktop/releases). The release pipeline targets macOS Apple Silicon and Windows x64/ARM64. Pick an artifact that is actually present in the release and check its notes.

Launch Specrails, install and sign in to at least one supported AI CLI, then add a project. Provider CLIs and their sign-in are separate from the app; they are not bundled model services.

The native application can open missions in their own windows and uses the OS webview: WebView2 on Windows and WebKit on macOS.

### npm application in your browser

Requires Node.js **20.19.0+**, Git and a signed-in provider CLI.

```sh
npm install -g specrails-desktop
specrails-desktop start
specrails-desktop add /absolute/path/to/project
```

Open [http://127.0.0.1:4200](http://127.0.0.1:4200). This distribution serves the web interface; it does not install the native application or its mission windows.

```sh
specrails-desktop list
specrails-desktop --status
specrails-desktop --help
specrails-desktop stop
```

`specrails-desktop mcp connect --client claude` (or `codex`) connects an agent to the [Specrails MCP server](docs/mcp.md), and `specrails-desktop mcp doctor` diagnoses that connection. See the [CLI reference](docs/cli.md).

## How work flows

| Step | What happens |
| --- | --- |
| Define | In a mission, the agent looks at the project and presents an Intent: the criteria and how each one is shown, what only you can answer, and what it decided for you and why. Auto Check, a reader that knows what you wrote but not what the agent answered, marks what is vague, what no criterion covers and what it would have to guess, and the agent settles it. You say yes once and it is a Spec. From then on its criteria change only through recorded amendments. |
| Build | One agent builds the Spec in its own checkout per repository. **Live**: you are present and confirm the delivery. **Alone on a rail**: a supervisor gives the agent its turns, waits on provider usage limits, the network or a spending limit, and stops on no progress, naming the rule that stopped it. |
| Verify and review | Core runs the project's checks on the host and classifies each one (passed, new failure, already failing, flaky, environment, not run). An independent reviewer reads the Spec and the change. |
| Deliver | Every criterion has its proof, verification passes and the review approves; then Specrails commits, pushes and opens a draft pull request written from the Spec. A project with no remote delivers to its local branch. |
| Chains | Saved Specs can be put in a chain: launched at once, built one after another in one checkout and one branch, and delivered as one pull request. Each Spec keeps its own criteria, rules and gate. |
| After | The **inbox** lists what needs you. A Jira issue linked to a Spec follows its state, and webhooks are told when a Spec starts, is delivered, stops, closes or is discarded. Checkouts are released a day after a Spec is closed or discarded. |

Other parts of the app:

| Area | What it does |
| --- | --- |
| Multiple repositories | One project owns one board and can include several local repositories. A Spec names the repositories it changes. See [multi-repository projects](docs/multi-repo-projects.md). |
| Missions | Converse with an agent using project, Spec and file references. Messages sent while the agent works wait for the next turn; **Steer** sends a correction into the running turn where the provider supports it. |
| Files | Browse and search each repository, read source and inspect the changes Specrails recorded. A read-only explorer, not an editor. |
| Processes and usage | An integrated terminal and the logs of background processes a mission started. Usage and estimated cost per project and app-wide; estimates are labelled and missing usage is not shown as zero. Spending limits per project and for the app are enforced on rails: a rail waits while its limit is used up. |
| Server recovery | If the local server stops, the desktop app restarts it on the same address and open windows reconnect. **Settings → About → Report a problem** saves a local, redacted ZIP after showing every file in it. See [server recovery](docs/internals/server-recovery-and-diagnostics.md). |

## Providers and integrations

Install and sign in to the provider CLI you want before starting work:

| Provider | Executable | Minimum version checked |
| --- | --- | --- |
| Claude Code | `claude` | none |
| Codex CLI | `codex` | 0.128.0 |
| Gemini CLI | `gemini` | 0.11.0 |
| Kimi Code | `kimi` | 0.27.0 |

**Local AI engines.** Any OpenAI-compatible endpoint registered in **Settings → Specrails Agents → Provider connections** can be selected like a provider and runs through the bundled local agent runner. Token usage is recorded; cost stays unknown unless you enter rates. See [local providers](docs/local-providers.md).

Git is required for checkouts and delivery. An authenticated `gh` is needed to open GitHub pull requests. Jira, webhooks and other services need their own configuration and credentials. Agents asked to connect should follow the [agent instructions](docs/agents/mcp.md). The [Specrails MCP server](docs/mcp.md) lets Claude Code, Codex or your own agent drive Specrails without the window.

## Core

Desktop's version and the Core it runs are separate. The current source accepts Core majors 4 to 7 (`SUPPORTED_CORE_MAJORS` in `server/core-package.ts`) and is developed against Core 7, integration contract 6.0. What Desktop uses from a Core is gated by the capabilities that Core reports. The desktop app bundles a Core; `SPECRAILS_CORE_BIN` overrides it. See [Core runtime selection and updates](docs/internals/core-runtime-updates.md).

## Develop from source

Use **Node 22.22.3** to match CI, plus npm and Git. The root package accepts Node 20.19+, but the Vite client needs **20.19+ on Node 20 or 22.12+ on Node 22 and later**. Native builds also need Rust and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/fjpulidop/specrails-desktop.git
cd specrails-desktop
npm ci
npm ci --prefix client
npm run dev
```

Web development starts the API on **4200** and Vite on **4201**, with hot reload, using your normal `~/.specrails` data.

For native features, run `npm run dev:desktop`. It starts **Specrails Staging** with its own identifier and ports (server 4300, client 4301) and opens your projects from `~/.specrails`, so quit the installed app first. `npm run dev:desktop -- --isolated` uses an empty `~/.specrails-dev` instead, and `--core [dir]` runs a local specrails-core checkout. See [CONTRIBUTING.md](CONTRIBUTING.md).

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Server, CLI, MCP bridge, local runner and client types |
| `npm test` | Server/CLI tests, then the Core compatibility check |
| `npm run test:client` | Client tests |
| `npm run test:scripts` | Build, packaging and release helper tests |
| `npm run ci` | Types, Core compatibility, scripts, both coverage gates, build and package check |
| `npm run build` | Build the server, client, CLI, MCP bridge and local runner |
| `npm run check:package` | Validate the built npm package |
| `npm run build:desktop` | Build native artifacts from available staged resources |

`build:desktop` does not assemble a complete, signed release bundle. `build:desktop:local` assembles local runtimes for macOS ARM64 only. Release resources, signing and publication are in [CI and releases](docs/ci-cd.md).

## Architecture and data

| Directory | Responsibility |
| --- | --- |
| `server/` | Express, WebSocket, SQLite, provider execution and project services |
| `client/` | React interface |
| `cli/` | Local server management and MCP connection commands |
| `mcp-bridge/` | stdio-to-server MCP bridge |
| `local-runner/` | Bundled agent runner for local OpenAI-compatible engines |
| `src-tauri/` | Native windows, webviews, OS integration and server lifecycle |

The data home is `~/.specrails/`: the project registry, per-project history and each Spec's record (`projects/<slug>/specs/<id>/`). Source files stay in your repositories; Specrails writes nothing of its own inside a Spec's checkout. The [architecture reference](docs/internals/architecture.md) describes the service boundaries.

The local server binds to loopback and authenticates API and WebSocket access. Specrails is a single-user application, not a server to expose publicly. Provider CLIs, update checks, websites and configured integrations can contact external services, and model calls send the context given to them and can cost money. See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Further reading

- [Documentation](docs/README.md)
- [Internal documentation](docs/internals/README.md)
- [Mission background processes and logs](docs/mission-processes.md)
- [Contributing](CONTRIBUTING.md) and [changelog](CHANGELOG.md)

Specrails Desktop is source-available under the [Functional Source License, Version 1.1, MIT Future License](LICENSE) (FSL-1.1-MIT). You can use, modify and redistribute it for any purpose other than a competing commercial product or service, and each version becomes available under the MIT license two years after its release. Versions up to and including 3.8.0 were released under the MIT license and remain available under it.

Development can be supported through [Ko-fi](https://ko-fi.com/D1D81Y002C).
