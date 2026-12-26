# Internals

These pages are for contributors and for people building on the app's local API. For how-to pages, go back to the [documentation index](../README.md).

Start with [the modular architecture decision](modular-architecture.md), [the architecture overview](architecture.md), [the source map](source-map.md) and [the shared contributor guide](../../AGENTS.md).

## Structure and contracts

| Doc | What it covers |
|-----|----------------|
| [architecture.md](architecture.md) | Server modules, how a Spec is defined, built, verified, reviewed and delivered, client layout, WebSocket protocol, security |
| [modular-architecture.md](modular-architecture.md) | Capability modules, where ports and adapters are worth it |
| [source-architecture.md](source-architecture.md) | Entry points, persistence boundaries, unused-code review |
| [source-map.md](source-map.md) | Generated navigation index of every source file (`npm run docs:source-map`) |
| [api-reference.md](api-reference.md) | REST routes under `/api/*` and `/api/projects/:projectId/*`, WebSocket events, versioning |
| [configuration.md](configuration.md) | App and project settings, Spec rules, spending limits, environment variables, switches, data directory |
| [operations-runbook.md](operations-runbook.md) | Start, stop, logs, recovery, a Spec on a rail that is not moving |

## Agents and Core

| Doc | What it covers |
|-----|----------------|
| [agent-sessions.md](agent-sessions.md) | Core resident agent sessions in Desktop: one host per scope, the runner, projection, rebuild, sub-agents |
| [core-runtime-updates.md](core-runtime-updates.md) | How Desktop finds, checks and updates Core |
| [mission-read-only-policy.md](mission-read-only-policy.md) | Read-only mission agents per provider, and what changes while a Spec is being built |
| [cloud-profiles-security.md](cloud-profiles-security.md) | Cloud profiles: who trusts whom, what holds it and what it does not defend against |
| [agent-policy-and-continuity.md](agent-policy-and-continuity.md) | The in-turn Claude `PreToolUse` policy hook and continuity across restarts |
| [user-environment.md](user-environment.md) | The person's own Claude Code and Codex setup in Specrails sessions |
| [agent-actions-audit.md](agent-actions-audit.md) | The per-project log of what agents read, wrote, ran and called |
| [existing-project-anchoring.md](existing-project-anchoring.md) | Out-of-scope items and the project rules inventory |
| [prompt-caching.md](prompt-caching.md) | Keeping what each turn sends friendly to the provider's prompt cache |
| [git-invocations.md](git-invocations.md) | Read-only git without optional locks, `index.lock` handling, diff limits in prompts |
| [adding-a-provider.md](adding-a-provider.md) | Adding an AI CLI: one adapter file and one registry entry |
| [local-agent-runner.md](local-agent-runner.md) | The bundled runner that makes an OpenAI-compatible endpoint act like an agent CLI |
| [gemini-mcp-registration.md](gemini-mcp-registration.md) | How MCP servers reach the Gemini CLI |

## MCP

| Doc | What it covers |
|-----|----------------|
| [mcp-v2.md](mcp-v2.md) | The contracts every MCP tool follows |
| [mcp-v2-settings-coverage.md](mcp-v2-settings-coverage.md) | Every GUI setting and the MCP call that reads and changes it |
| [mcp-response-envelope.md](mcp-response-envelope.md) | The envelope of the in-app agent's `specrails_mission` tool |
| [mcp-activity-in-desktop.md](mcp-activity-in-desktop.md) | How what an external MCP client does shows in Desktop |
| [companion-inbox-decisions.md](companion-inbox-decisions.md) | The paired Companion as a remote for the inbox |

## Desktop app and UI

| Doc | What it covers |
|-----|----------------|
| [../../DESIGN.md](../../DESIGN.md) | The design system: colour, type, radius, elevation, motion and component tokens |
| [modal-standard.md](modal-standard.md) | One modal primitive, five sizes, one anatomy, named layers |
| [native-window-surfaces.md](native-window-surfaces.md) | Settings surfaces as native OS windows in the desktop app |
| [server-recovery-and-diagnostics.md](server-recovery-and-diagnostics.md) | Relaunching the local server, crash markers, event-loop stall probe, the "Report a problem" ZIP |
| [startup-recovery-audit.md](startup-recovery-audit.md) | Startup and update failures and the rule that prevents each |
| [browser-capture-performance.md](browser-capture-performance.md) | The mission browser capture pipeline and its tuning |
| [browser-native-retina-audit.md](browser-native-retina-audit.md) | Native mission browser on macOS and sharp Retina captures |
| [browser-login-popups.md](browser-login-popups.md) | Sign-in popups in the embedded browser |
| [code-explorer-story.md](code-explorer-story.md) | The per-file construction story in the Files workspace |
| [ci-performance.md](ci-performance.md) | How CI and release jobs run and reuse green results |

Desktop registers Claude Code, Codex CLI, Gemini CLI and Kimi Code. See [`../codex.md`](../codex.md) and the [provider adapters](../../server/providers/) for what each one supports.

## Contributing

For coding conventions, file naming, the coverage policy and WebSocket invariants, see [`AGENTS.md`](../../AGENTS.md). `CLAUDE.md` imports that guide.
