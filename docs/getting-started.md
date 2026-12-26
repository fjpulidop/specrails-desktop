# Getting started

From installing the app to your first delivered Spec.

## What you need

- A Git repository to work on.
- **Claude Code** or **Codex** installed and signed in (Specrails drives your own CLI).

If you install with npm you also need **Node.js 20+** and `git` on your PATH. The desktop app bundles its own Node and Git.

## Install

### Desktop app (recommended)

Download a build for your system from the [latest release](https://github.com/fjpulidop/specrails-desktop/releases/latest) (the **Download** button on [specrails.dev](https://specrails.dev) links the same files):

- **macOS**: `specrails-desktop-<version>-aarch64.dmg` (Apple Silicon, notarised)
- **Windows**: `specrails-desktop-<version>-x64-setup.exe` (`-arm64-setup.exe` on ARM64)

The app bundles the server and Specrails Core, and resolves your PATH at startup. See [macOS](platforms/macos.md) or [Windows](platforms/windows.md) if something looks off.

### npm

```bash
npm install -g specrails-desktop
specrails-desktop start
```

Then open `http://127.0.0.1:4200`.

## Add a project

Click **Add project** in the left sidebar and pick one:

- **Talk it through in a mission**: tell the agent what you want to achieve; it finds the repositories that fit (or creates one), and you approve the plan on a card.
- **Existing project**: a local folder, or a repository cloned from GitHub. Add more folders for a project with several repositories.
- **New project**: Specrails creates an empty Git repository, adds it and opens a mission in it.

Or from the terminal: `specrails-desktop add /path/to/project`.

The project registers at once. Its Specrails data (specs, settings, history) lives under `~/.specrails/projects/<slug>/`, never in your repository. Specrails uses every supported CLI it finds; with none, the dialog says so.

## Your first Spec

1. Click **New spec** on the board (or start a mission). A mission opens: a conversation with the agent.
2. Say what you want. The agent looks at the project and presents an **Intent** on one card: what will be true when it is done, what is yours to decide and what it will do if you say nothing.
3. Answer what is yours and change what you do not like. Meanwhile, Auto Check reads the Intent with fresh eyes.
4. Say yes once: **Build it now**, **Leave it to build alone** or **Just save it**. The Intent becomes a **Spec**.

Details: [Creating specs](creating-specs.md).

## Build and deliver it

- **Build it now**: the agent builds in the conversation and asks you before delivering.
- **Leave it to build alone**: it goes to a rail. The agent builds it within the Spec's rules (a time and spend limit among them) while a supervisor keeps it going. **Rails** shows what it has worked and spent.

The agent proves each criterion, Specrails Core runs the project's checks on your machine, and an independent reviewer reads the change. Only then does Specrails commit, push and open a draft pull request written from the Spec. Anything that needs you (an Intent waiting for your yes, an amendment to a criterion, a delivery waiting for your word, a stopped Spec) appears in the **inbox**.

## Next

- [Creating specs](creating-specs.md): the Spec panel, rules of a rail, chains.
- [Tracking cost](tracking-cost.md): Analytics and spending limits.
- [Using Codex](codex.md)
- [Terminal panel](terminal.md)
- [Customising the app](customizing.md)
- [MCP server](mcp.md): drive Specrails from Claude Code or Codex.
- [CLI reference](cli.md)

## Troubleshooting

**Port 4200 already in use**

```bash
specrails-desktop stop
lsof -i :4200    # macOS / Linux: find what holds the port
```

**A CLI is not found or not signed in.** Sign in to `claude` (or set `ANTHROPIC_API_KEY`) or to `codex`. **Copy diagnostics** in the install-instructions dialog shows the resolved PATH, where each tool was found and the login-shell status.

More in the [Operations runbook](internals/operations-runbook.md).
