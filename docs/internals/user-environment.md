# Your own Claude Code / Codex setup in Specrails sessions

People arrive with a configured CLI: instructions, MCP servers, skills, slash
commands, sub-agents, plugins, hooks. This page audits what Specrails changes
when it spawns Claude Code and Codex, and how the person's own setup carries
over with nothing to reconfigure. Module: [server/modules/user-environment](../../server/modules/user-environment/README.md).

## How sessions are spawned

| Surface | Claude Code | Codex |
| --- | --- | --- |
| Missions (Core session) | `--setting-sources project,local`, `--system-prompt` (Specrails' operator prompt), `--dangerously-skip-permissions` with a read-only tool set (`--tools`), `--mcp-config` (Specrails + the person's enabled user servers), never `--strict-mcp-config`; cwd = app-owned `~/.specrails/agent-cwd/…` | `codex app-server` on the person's own `CODEX_HOME`; `approvalPolicy: never`, read-only sandbox, `developerInstructions` added to theirs; `-c mcp_servers.<name>.enabled=false` only for servers turned off in Specrails |
| Building a Spec, live or on a rail (Core session) | Same flags with the bypass level and the default tool set; cwd = the Spec's checkout | Same, `danger-full-access` sandbox inside the checkout |
| Reviewer (one-shot Core session) | Read-only tools, no sub-agents, no connectors; cwd = the Spec's checkout | Read-only sandbox |
| Intent reader, titles, summaries, structured transforms (CLI spawn) | `--setting-sources project,local`, tool policies `none`/`read-only` | `codex exec` on the person's `CODEX_HOME` |

Every Claude directory Specrails owns also gets `.claude/settings.local.json`
with its policy hook (`PreToolUse`, [agent-policy](../../server/modules/agent-policy/README.md))
and, in missions, the connectors' `deniedMcpServers`. A Spec's checkout gets no
framework files: only that managed settings file and what is carried below,
none of which reaches a commit.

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

| Configuration | Claude Code (missions, building a Spec) | Claude Code (reviewer, transforms) | Codex (every surface) |
| --- | --- | --- | --- |
| User instructions (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`) | Was lost by accident. **Fixed**: carried as a rule (imports inlined) | Off on purpose: an independent read, no cross-project memory | Honored |
| Project instructions (`CLAUDE.md`, `AGENTS.md`) | Honored when building (the checkout); missions run outside the project on purpose (operator, project context comes from Specrails) | Honored | Honored |
| User settings: hooks | Was lost. **Fixed**: chained beside the policy hook in the local settings | Off on purpose | Honored (`hooks.json`, trusted) |
| User settings: enabled plugins | Was lost. **Fixed**: `enabledPlugins` in the local settings (installed plugins load with their skills, hooks and servers) | Off on purpose | Honored |
| User settings: `env` | Not carried on purpose: values may be secrets and would land in session folders; reported as a conflict | Off | Honored (config.toml) |
| User settings: permissions, `defaultMode` | Overridden on purpose: Specrails maps its own level (read-only missions, bypass in a Spec's checkout, the policy hook on top); an `ask` rule would stall an unattended session | Same | `approval_policy` overridden (`never`), sandbox per surface |
| Model, effort, output style | Overridden on purpose: the model and effort picked in Specrails; Specrails' system prompt replaces the output style | Same | Model and effort overridden; the rest of config.toml honored |
| MCP servers, user scope | Honored: Specrails passes the person's enabled servers (tool search keeps them cheap); Settings ▸ Connectors and a project's own list turn some off | Off on purpose | Honored, minus servers turned off in Specrails |
| MCP servers, local scope (`claude mcp add` in a project) | Lost: keyed by the person's checkout path, not the Spec's checkout. Reported as `local_mcp_not_loaded`; carrying needs per-project connector rows | Lost | — |
| MCP servers, project `.mcp.json` | Honored when building; missions run outside the project | Off | Project `config.toml` as Codex decides |
| Skills, commands, sub-agents (user) | Was lost. **Fixed**: linked per entry at the lowest priority (a project entry of the same name wins) | Off on purpose | Honored (skills, prompts, agents) |
| Skills, commands, sub-agents (project) | Honored when building (the checkout) | Honored | Honored |
| Specrails' own MCP server in the user config | Excluded on purpose (sessions use their capability-bound one) | Same | Same |
| Config home relocation (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) | Honored (followed when carrying; forwarded in minimal environments) | Honored | Honored (never relocated for sessions; the per-project home of old plugin installs is only an install record) |

## What carrying does

`UserEnvironmentCarrier` runs at every mission turn (app-owned cwd, next to the
policy hook) and every build turn (each checkout of the Spec), for providers whose
contract says `userEnvironment.sessions: 'carried'` (Claude Code). Codex
declares `native`: nothing is written for it.

- **Hooks**: the person's groups are added to `.claude/settings.local.json`
  beside Specrails' `PreToolUse` policy hook, never replacing it. An identical
  group already there is not duplicated; a later policy-hook refresh keeps them.
- **Plugins**: their `enabledPlugins` (true) entries; a project's explicit choice wins.
- **Skills, sub-agents, commands**: links to `~/.claude/{skills,agents,commands}/<name>`,
  only where nothing of that name exists. Windows lets only an administrator (or
  the developer mode) link one single file: without that right the file is copied,
  the copy follows the person's file, and it is taken away only while it is as we
  left it ([link-entry.ts](../../server/util/link-entry.ts)).
- **Instructions**: `.claude/rules/specrails-user-instructions.md`, their
  `CLAUDE.md` with `@imports` inlined (five levels, cycles skipped).

Bookkeeping is exact, never guessed: a sidecar (`.claude/specrails-user-environment.json`)
in the app-owned cwd; in a Spec's checkout the overlay manifest records the
links, the rule and the carried settings (`carried`), so they are excluded from
the commit and from what the review counts as the work. A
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
- The reviewer, the Intent reader and transforms keep Specrails' baseline (an
  independent read, structured outputs, no cross-project memory). Codex has no
  such isolation.
- Local-scope Claude MCP servers and the settings `env` block (see the table).
