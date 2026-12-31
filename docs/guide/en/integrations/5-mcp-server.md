# Control Specrails from another AI {#mcp-server}

The Specrails MCP server lets an AI assistant such as Claude Code or Codex work with Specrails: read your projects, define and build Specs, and follow the work. The agent in your missions uses the same tools.

## Connect Claude Code or Codex

Specrails MCP is on by default. Open **Settings ▸ MCP** and click **Connect** next to Claude Code or Codex, or run one command in a terminal:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails adds itself to the client's own configuration, keeps a backup of the file, writes no access token and checks the connection right away. Running it again is harmless. Start a new Claude Code or Codex session afterwards. **Copy command** gives you the client's own command if you prefer to run it yourself. For other assistants, press **Copy config** under **Client config**; it contains no token.

`specrails-desktop mcp status` shows which clients are installed and connected. If something doesn't work, run `specrails-desktop mcp doctor`. It checks the app, the access token file, the bridge and the Node that runs it, each client's entry and a real connection, and gives the fix for each problem. It changes nothing. After a Node upgrade, click **Connect** again if your assistant stopped finding Specrails.

## Decide what an assistant may do

**Settings ▸ MCP** keeps connected assistants under four permission tiers. **Read** is always on; **Write**, **AI spawn** (building Specs and other work that costs money) and **Destructive** are on by default, and you can switch any of them off. A call that needs a switched-off tier is refused with a message naming it. These tiers also decide what [Companion](4-mobile-companion.md) may do.

**Ask before spending** (in the same panel) is the amount above which an assistant must ask you before starting paid work; deliveries, pull requests and deletions always ask. Assistants get one compact set of 11 tools, with suggested next steps and answers in your language. Your missions use this set too.

Every decision reaches you as a short menu with the recommended option first. Before anything irreversible, or paid work above your limit, the assistant shows a preview and asks; your yes applies only to that exact action. The MCP server lives inside the app and listens only on your machine, so Specrails must be running; closing the window keeps it running in the menu bar on a Mac, and in the tray on Windows and Linux.

With a cloud profile, an assistant can also see what your other computers are doing and ask them for work. It needs your yes each time to let a computer in, to [ask another one](../cloud/3-ask-another-computer.md) for something, to take over what it builds, to take a project out of the cloud and to delete a profile or the account. Whether a computer accepts orders is decided only in its own window.

## Use your own MCP servers in missions

**External MCP servers**, also in **Settings ▸ MCP**, makes your own servers available to the agent in your missions. Tick a provider to switch one on, or use **Add custom**. Missions use these tools without asking you first, so add only servers you trust.

## For agents only: connect your client

When a person asks an agent to connect, read the [dedicated MCP connection runbook](https://specrails.dev/for-agents/mcp.md). It covers the one-command connect, manual registration for Claude Code and Codex, verification and troubleshooting. The web version is plain Markdown and needs no JavaScript.

Keep Specrails running. No token belongs in client configuration. Registration alone is not proof of connection: complete `initialize`, `tools/list` and a read-only call, such as `specrails_overview` with `{"action":"app"}`.

### Work with several repositories

A project owns one set of Specs. A Spec can name several repositories, and the same path in two repositories is not the same file.

### Define and build a Spec

A mission's conversation defines an Intent; with your yes it becomes a Spec. One agent then builds it, live in that conversation or alone on a rail with its rules, and delivering goes through a check of every criterion and an independent review. An assistant reads a Spec with `specrails_specs` (`record`) and waits on it with `specrails_wait`; the yes, and any change to the Spec, stay yours.

### Read the result

A call that returns is not proof that the action succeeded: read its errors and identifiers. Never guess an id or a path from an old conversation.
