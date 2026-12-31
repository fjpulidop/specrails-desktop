# Specrails Desktop documentation

These pages explain how to install Specrails Desktop, how its features work and what to do when something looks wrong. The in-app user guide lives in [`guide/`](guide/). Contributors and people building on the local API should read [`internals/`](internals/README.md).

## How work flows

1. In a **mission** (a conversation), you say what you want. The agent looks at your project and presents an **Intent** on one card: what will be true when it is done, how each thing is shown and what is yours to decide.
2. Auto Check reads it with fresh eyes. You say yes once, and it becomes a **Spec** with acceptance criteria.
3. One agent builds the Spec, either **live** with you present or **alone on a rail**, where a supervisor keeps it going within the Spec's rules and your spending limits.
4. Core verifies the work on your machine, an independent review checks it, and Specrails delivers it as a pull request.

Specs can be linked into **chains**. The **inbox** lists what needs you.

## For agents

When asked to connect to Specrails MCP, read [the agent runbook](agents/mcp.md). It covers Claude Code and Codex, keeps existing servers and requires a real read-only check.

## Start here

- [Getting started](getting-started.md): install the app, add a project, define and deliver your first Spec.

## Guides

| Guide | Use it when you want to… |
|-------|--------------------------|
| [Creating Specs](creating-specs.md) | agree on what you want, build it now or leave it to build alone, link Specs into chains |
| [Projects with several repositories](multi-repo-projects.md) | work on a product that spans several repositories |
| [Messages during a mission](agent-live-steering.md) | give the agent new instructions while it works |
| [Mission applications and process logs](mission-processes.md) | start an application, stop it or read its output |
| [Exploring files](code-explorer.md) | browse a project's repositories read-only |
| [Using Codex](codex.md) | use the Codex CLI instead of, or alongside, Claude Code |
| [Local AI engines](local-providers.md) | connect an OpenAI-compatible local endpoint |
| [Tracking cost](tracking-cost.md) | see what AI costs you and set spending limits |
| [Subscription usage](subscription-usage.md) | see how much of your Claude or Codex plan is left |
| [Customising the app](customizing.md) | change the theme and settings |
| [Terminal panel](terminal.md) | use the built-in terminal |
| [Detachable mission windows](features/detachable-mission-windows.md) | open a mission in its own window |
| [Jira integration](jira-integration-plan.md) | keep a Jira issue in step with each Spec |
| [MCP server](mcp.md) | drive Specrails from an MCP client |
| [CLI reference](cli.md) | start the app, manage projects or connect an MCP client from the terminal |
| [CI and releases](ci-cd.md) | understand how Desktop is checked and published |

## Platform notes

- [macOS](platforms/macos.md): Finder and Dock launches, PATH resolution
- [Windows](platforms/windows.md): installers, SmartScreen, PowerShell, ConPTY
- [Windows feature parity](platforms/windows-parity.md): what is checked on Windows

## Quick answers

- **How do I install it?** See [Getting started](getting-started.md).
- **What is a rail?** A Spec built by one agent with nobody present. See [Creating Specs](creating-specs.md#building-it).
- **How do I cap spending?** See [Tracking cost](tracking-cost.md#spending-limits).
- **How do I connect Claude Code or Codex over MCP?** See [the agent runbook](agents/mcp.md) or [MCP server](mcp.md#connecting-a-client).

## Internals

- [Architecture](internals/architecture.md): server modules, client layout, WebSocket protocol
- [API reference](internals/api-reference.md): REST routes and WebSocket events
- [Configuration](internals/configuration.md): settings, environment variables, switches
- [Operations runbook](internals/operations-runbook.md): start, stop, recovery
- [Adding a provider](internals/adding-a-provider.md): wiring a new AI CLI
- [All internals](internals/README.md)
