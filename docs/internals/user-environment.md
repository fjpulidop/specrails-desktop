# Your own Claude Code / Codex setup in Specrails sessions

People arrive with a configured CLI: instructions, MCP servers, skills, slash
commands, sub-agents, plugins, hooks. This page audits what Specrails changes
when it spawns Claude Code and Codex, and how the person's own setup carries
over with nothing to reconfigure. Module: [server/modules/user-environment](../../server/modules/user-environment/README.md).

## How sessions are spawned

| Surface | Claude Code | Codex |
| --- | --- | --- |
| Missions (Core session) | `--setting-sources project,local`, `--system-prompt` (Specrails' operator prompt), `--dangerously-skip-permissions` with a read-only tool set (`--tools`), `--mcp-config` (Specrails + the person's enabled user servers), never `--strict-mcp-config`; cwd = app-owned `~/.specrails/agent-cwd/…` | `codex app-server` on the person's own `CODEX_HOME`; `approvalPolicy: never`, read-only sandbox, `developerInstructions` added to theirs; `-c mcp_servers.<name>.enabled=false` only for servers turned off in Specrails |
| Intent (Core session) | Same flags with the bypass level and the default tool set; cwd = the Intent worktree | Same, `danger-full-access` sandbox inside the worktree |
| Rails and loops (Core executor, legacy queue) | `--setting-sources project,local`, `--append-system-prompt` (keeps Claude's own prompt), bypass for writers, `--strict-mcp-config` + plan mode for read-only roles; cwd = an isolated worktree | `codex exec` on the person's own `CODEX_HOME`, `approval_policy="never"`, sandbox per role |
| Explore chat, spec generation, titles, structured transforms | `--setting-sources project,local` (user scope only with "My approved MCPs"), tool policies `none`/`read-only` | `codex exec` on the person's `CODEX_HOME` |

Every Claude directory Specrails owns also gets `.claude/settings.local.json`
with its policy hook (`PreToolUse`, [agent-policy](../../server/modules/agent-policy/README.md))
and, in missions, the connectors' `deniedMcpServers`. Worktrees get the project
overlay (relocated `.claude` kit, `.mcp.json`, `CLAUDE.md`/`AGENTS.md`, OpenSpec
config) as links or copies that never reach a commit.

`--setting-sources project,local` turns the whole **user scope** off: verified on
Claude Code 2.1.337 against a fixture home (offline, a capture endpoint): user
`CLAUDE.md`, `settings.json` (hooks, enabled plugins, env, permissions, model),
`~/.claude/{skills,agents,commands}` and `~/.claude.json` MCP servers do not load;
the project's `CLAUDE.md`, rules, settings, `.claude/*` entries and `.mcp.json`
(without approval in `-p` mode) do. The same run showed what the project/local
scope can still carry: local-settings `hooks` and `enabledPlugins` (installed
plugins load with their skills and hooks), linked `.claude/{skills,agents,commands}`
entries, and `.claude/rules/*.md`. A linked `CLAUDE.md` loads but loses its
relative `@imports`; imports outside the project are refused headless.

## Audit

| Configuration | Claude Code (missions, Intent) | Claude Code (rails, loops, transforms) | Codex (every surface) |
| --- | --- | --- | --- |
| User instructions (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`) | Was lost by accident. **Fixed**: carried as a rule (imports inlined) | Off on purpose: reproducible autonomous runs, no cross-project memory | Honored |
| Project instructions (`CLAUDE.md`, `AGENTS.md`) | Honored in Intent (checkout or overlay copy); missions run outside the project on purpose (operator, project context comes from Specrails) | Honored | Honored |
| User settings: hooks | Was lost. **Fixed**: chained beside the policy hook in the local settings | Off on purpose | Honored (`hooks.json`, trusted) |
| User settings: enabled plugins | Was lost. **Fixed**: `enabledPlugins` in the local settings (installed plugins load with their skills, hooks and servers) | Off on purpose | Honored |
| User settings: `env` | Not carried on purpose: values may be secrets and would land in session folders; reported as a conflict | Off | Honored (config.toml) |
| User settings: permissions, `defaultMode` | Overridden on purpose: Specrails maps its own level (read-only missions, bypass in worktrees, the policy hook on top); an `ask` rule would stall an unattended session | Same | `approval_policy` overridden (`never`), sandbox per surface |
| Model, effort, output style | Overridden on purpose: the model and effort picked in Specrails; Specrails' system prompt replaces the output style | Same | Model and effort overridden; the rest of config.toml honored |
| MCP servers, user scope | Honored: Specrails passes the person's enabled servers (tool search keeps them cheap); Settings ▸ Connectors and a project's own list turn some off | Off on purpose (read-only roles: strict) | Honored, minus servers turned off in Specrails |
| MCP servers, local scope (`claude mcp add` in a project) | Lost: keyed by the checkout path, not the worktree. Reported as `local_mcp_not_loaded`; carrying needs per-project connector rows | Lost | — |
| MCP servers, project `.mcp.json` | Honored in Intent; missions run outside the project | Honored (strict for read-only roles) | Project `config.toml` as Codex decides |
| Skills, commands, sub-agents (user) | Was lost. **Fixed**: linked per entry at the lowest priority (a project entry of the same name wins) | Off on purpose | Honored (skills, prompts, agents) |
| Skills, commands, sub-agents (project) | Honored (worktree overlay) | Honored | Honored |
| Specrails' own MCP server in the user config | Excluded on purpose (sessions use their capability-bound one) | Same | Same |
| Config home relocation (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) | Honored (followed when carrying; forwarded in minimal environments) | Honored | Honored (never relocated for sessions; the per-project home of old plugin installs is only an install record) |

## What carrying does

`UserEnvironmentCarrier` runs at every mission turn (app-owned cwd, next to the
policy hook) and every Intent turn (each Intent worktree), for providers whose
contract says `userEnvironment.sessions: 'carried'` (Claude Code). Codex
declares `native`: nothing is written for it.

- **Hooks**: the person's groups are added to `.claude/settings.local.json`
  beside Specrails' `PreToolUse` policy hook, never replacing it. An identical
  group already there is not duplicated; a later policy-hook refresh keeps them.
- **Plugins**: their `enabledPlugins` (true) entries; a project's explicit choice wins.
- **Skills, sub-agents, commands**: links to `~/.claude/{skills,agents,commands}/<name>`,
  only where nothing of that name exists.
- **Instructions**: `.claude/rules/specrails-user-instructions.md`, their
  `CLAUDE.md` with `@imports` inlined (five levels, cycles skipped).

Bookkeeping is exact, never guessed: a sidecar (`.claude/specrails-user-environment.json`)
in the app-owned cwd; in worktrees the overlay manifest records the links, the
rule and the carried settings (`carried`). Any full overlay pass (hand-off,
rails, delegated steps) recognises those entries as its own, removes them and
renders the managed settings back to Specrails' baseline, so a run never
inherits them and nothing carried can reach a commit or the Intent diff. A
checkout that brings its own `.claude/settings.local.json` keeps it: hooks and
plugins are then not carried there (said in a warning).

The one switch is the app setting `user_environment.carry` (default on):
`PATCH /api/user-environment`, `specrails_settings` section `user_environment`,
or the switch in the summary's details.

## Inventory

`GET /api/user-environment[?projectId=]` and `specrails_system(action: "environment")`
report per provider: config home, how sessions get it (`native`, `carried`,
`off`), counts and names (MCP servers honoured, skills, commands, sub-agents,
installed and enabled plugins, hook events), whether an instructions file
exists, the project's own scope when asked, and conflicts (the codes above).
Never file contents or values: `env` and permission rules are counted,
server definitions are never read beyond their names. The client shows one
line on the Welcome screen and in Project settings ▸ Agent instructions.

## Not changed, and why

- Core owns `--setting-sources project,local`: a Core policy field asking for
  `user,project,local` would replace the carrying for Core sessions.
- Rails, loops and transforms keep Specrails' baseline (Core's stated
  isolation for autonomous roles, structured outputs, cross-project memory).
  Codex has no such isolation: its rails see the person's full config.
- Local-scope Claude MCP servers and the settings `env` block (see the table).
