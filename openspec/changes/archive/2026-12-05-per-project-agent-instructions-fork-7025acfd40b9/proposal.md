# Proposal

## Why

Specrails has only app-wide agent instructions (Settings, mission agent), identical for every project, and they never reached Intent. Projects need to steer the agent differently, and writing conventions into the repositories Specrails works in is forbidden. Per-project instructions are therefore stored in the project's app-data folder under `~/.specrails/projects/<slug>/`, outside every repository.

## What Changes

- New `agent-instructions` server module: pure domain (8,000-char bound, normalization, project-over-app resolution into `project` / `app` / `none`), an owner-only atomic file store (`agent-instructions.md`, empty text deletes the file) and `GET`/`PUT /:projectId/agent-instructions` HTTP routes with a `project.agent_instructions_changed` broadcast.
- Mission prompt: the effective instructions follow the operator core on every turn, with a project-specific preamble when the source is project. With no instructions the prompt is unchanged.
- Intent: receives the same effective instructions (project, else app-wide, empty by default) after the Intent persona; the repository's own AI artifacts are still used read-only. Implementation rails do not receive them.
- Both preambles and the Intent persona tell the agent to name contradicting instructions and ask the person which to follow.
- Codex gets a per-project operator cwd (`agent-cwd/projects/<projectId>`) when the project has its own instructions.
- Project settings gets an "Agent instructions" section (client component, section id, registry entry, locale strings in 8 languages for settings and commands).
- MCP parity: v2 `specrails_settings` section `agent_instructions` (changing always requires confirmation; person text is untrusted) and v1 `specrails_settings` with `projectId` + `projectAgentInstructions`; MCP i18n in 8 languages.
- Docs, module README, boundary manifest and architecture test updated.

## Capabilities

### New Capabilities
- `project-agent-instructions`: per-project agent instructions stored outside repositories, managed from project settings and MCP, applied to mission and Intent turns.

### Modified Capabilities

## Impact

Server (`server/modules/agent-instructions`, missions runtime, project settings router, MCP v1/v2), client project settings UI and locales, docs. No database migration. No file is written inside any project repository.
