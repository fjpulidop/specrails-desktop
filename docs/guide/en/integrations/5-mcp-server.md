# Control Specrails from another AI {#mcp-server}

The Specrails MCP server lets an AI assistant such as Claude Code or Codex work with Specrails: read your projects, write specs, launch rails and follow the work. The agent in your missions uses the same tools.

## Connect Claude Code or Codex

Specrails MCP is on by default. Open **Settings ▸ MCP** and click **Connect** next to Claude Code or Codex, or run one command in a terminal:

```bash
specrails-desktop mcp connect --client claude   # or codex
```

Specrails adds itself to the client's own configuration, keeps a backup of the file, writes no access token and checks the connection right away. Running it again is harmless. Start a new Claude Code or Codex session afterwards. **Copy command** gives you the client's own command if you prefer to run it yourself. For other assistants, press **Copy config** under **Client config**; it contains no token.

`specrails-desktop mcp status` shows which clients are installed and connected. If something doesn't work, run `specrails-desktop mcp doctor`. It checks the app, the access token file, the bridge and the Node that runs it, each client's entry and a real connection, and gives the fix for each problem. It changes nothing. After a Node upgrade, click **Connect** again if your assistant stopped finding Specrails.

## Decide what an assistant may do

**Settings ▸ MCP** keeps connected assistants under four permission tiers. **Read** is always on; **Write**, **AI spawn** (launching rails and runs that cost money) and **Destructive** are on by default, and you can switch any of them off. A call that needs a switched-off tier is refused with a message naming it. These tiers also decide what [Companion](4-mobile-companion.md) may do. The agent in your missions follows its own [permission level](6-agent-chat.md).

**Ask before spending** (in the same panel) is the amount above which an assistant must ask you before starting paid work; merges, pull requests and deletions always ask. With **Simplified MCP tools** on (the default), assistants get a compact set of 15 tools, with suggested next steps and answers in your language. Your missions use this set too.

Every decision reaches you as a short menu with the recommended option first. Before anything irreversible, or paid work above your limit, the assistant shows a preview and asks; your yes applies only to that exact action. The MCP server lives inside the app and listens only on your machine, so Specrails must be running; closing the window keeps it running in the tray.

## Use your own MCP servers in missions

**External MCP servers**, also in **Settings ▸ MCP**, makes your own servers available to the agent in your missions. Tick a provider to switch one on, or use **Add custom**. Missions use these tools without asking you first, so add only servers you trust.

## For agents only: connect your client

When a person asks an agent to connect, read the [dedicated MCP connection runbook](https://specrails.dev/for-agents/mcp.md). It covers the one-command connect, manual registration for Claude Code and Codex, verification and troubleshooting. The web version is plain Markdown and needs no JavaScript.

Keep Specrails running. No token belongs in client configuration. Registration alone is not proof of connection: complete `initialize`, `tools/list` and a read-only call, such as `specrails_overview` with `{"action":"app"}`.

### Work with several repositories

A project owns one backlog. A spec can name several repositories, and the same path in two repositories is not the same file. Use rails and loops to change several repositories.

### Drive an Intent

An agent can run a whole Intent. `intent_start` sends its message as the first turn. `intent_add_repository` adds a repository to the Intent and `intent_launch_order` records the order between the repositories’ pull requests. `intent_hand_off` and `intent_relaunch` accept `options.verifyInCi` to leave verification to CI when a check cannot run here. The Hand off preview names the repositories that have no check.

### Read the result

A call that returns is not proof that the action succeeded: read its errors and identifiers. Never guess an id or a path from an old conversation.
