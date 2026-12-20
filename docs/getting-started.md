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
2. Say what you want. The agent reads the project, asks what it needs, and presents an **Intent**: problem, outcome and acceptance criteria.
3. In the Spec panel, settle the criteria and open questions. A fresh reader checks the Intent and marks anything vague.
4. Click **Save as Spec**.

Details: [Creating specs](creating-specs.md).

## Build and deliver it

Choose how:

- **Build it live**: the agent builds in the conversation and asks you before delivering.
- **Launch on a rail**: the agent builds it alone within the Spec's rules (a time and spend limit among them) while a supervisor keeps it going. **Rails** shows what it has worked and spent.

The agent proves each criterion, Specrails Core runs the project's checks on your machine, and an independent reviewer reads the change. Only then does Specrails commit, push and open a draft pull request written from the Spec. Anything that needs you (an amendment to a criterion, a delivery waiting for your word, a stopped Spec) appears in the **inbox**.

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
