# Tasks

## 1. Module core

- [x] 1.1 Pure domain: bound, normalization, project-over-app resolution
  - Evidence: server/modules/agent-instructions/domain.ts, domain.test.ts (asserts normalization, bound and source resolution)
- [x] 1.2 Owner-only atomic file store outside repositories, empty deletes, links rejected, only ENOENT clears silently
  - Evidence: server/modules/agent-instructions/adapters/file-store.ts, file-store.test.ts (asserts owner-only write, removal, directory and file links into a repository rejected)
- [x] 1.3 GET/PUT routes, validation, broadcast only after a successful write
  - Evidence: server/modules/agent-instructions/adapters/http.ts, server/project-router-settings.ts and server/modules/agent-instructions/adapters/http.test.ts (asserts mounted PUT/GET, project-scoped broadcast, normalized writes, and failed clear preserving the old text without a broadcast)
- [x] 1.4 Module index, README, boundaries and architecture rule
  - Evidence: server/modules/agent-instructions/index.ts, README.md, server/modules/boundaries.json, server/modules/architecture.test.ts (asserts the dependency rule)

## 2. Prompt application

- [x] 2.1 Mission prompt applies effective instructions per turn; conflict-escalation rule in preambles and Intent persona
  - Evidence: agent-operator-prompt.ts, agent-flow-prompt.ts, agent-chat-manager.test.ts (next-turn edits), agent-operator-prompt.test.ts and agent-flow-prompt.test.ts (preambles, persona rule and unchanged mission prompt without instructions)
- [x] 2.2 Preferences reach resident Core sessions and Intent through the session system prompt; set, edit and clear update in place
  - Evidence: agent-chat-manager.ts, core-session-runner.ts, agent-chat-manager.test.ts and mission-flow-turns.test.ts (assert session.open/session.update requests, project precedence and fallback on resident Codex and Intent turns)
- [x] 2.3 Turn waits until Core applies the exact requested prompt, including a clear over a pending deferred update; Stop cancels the wait
  - Evidence: core-session-runner.ts, core-session-runner.test.ts (asserts waiting for a deferred prompt, stopping without sending, waiting for a deferred clear over a pending prompt)
- [x] 2.4 Per-project Codex cwd with new generation on cwd change
  - Evidence: agent-cwd-manager.ts, core-session-runner.ts, agent-cwd-manager.test.ts, agent-chat-manager.test.ts, mission-flow-turns.test.ts (assert per-project cwd and cwd mismatch handling)
- [x] 2.5 Event type, missions README and test fixture type fixes
  - Evidence: server/types.ts, server/modules/missions/README.md, agent-chat-manager.test.ts (typed fixtures; types.ts and README have no test)

## 3. Settings UI

- [x] 3.1 Agent instructions section with registry, section id and locales, project-bound requests, clear-and-save removal
  - Evidence: ProjectAgentInstructionsSection.tsx, project-settings-sections.tsx, project-settings-section-ids.ts, settings-registry.ts, client/src/locales/*, ProjectAgentInstructionsSection.test.tsx (asserts creation, confirmed removal via an empty editor or Use global, project-bound late saves, over-limit blocking and project-scoped external refresh)
- [x] 3.2 Failed initial load shows a project-scoped error with retry; retry restores editing without exposing the previous draft
  - Evidence: ProjectAgentInstructionsSection.tsx, ProjectAgentInstructionsSection.test.tsx (asserts retry of a failed project load without exposing the previous draft, confirmation or save retry)

## 4. MCP parity

- [x] 4.1 v2 `agent_instructions` section with confirmation and shared normalization
  - Evidence: server/mcp/v2/tools/settings.ts, server/mcp/v2/tools/settings.test.ts and server/mcp/v2/i18n/*/settings.json (tests assert the normalized boundary on both HTTP and MCP v2, no PUT before confirmation, and read after write)
- [x] 4.2 v1 `projectAgentInstructions` settled before other app settings
  - Evidence: server/mcp/tools/app-settings.ts, server/mcp/tools/app-settings.local.test.ts and wire-briefs.ts (tests assert GET/PUT calls and preservation of other app settings when projectId is missing or the project write is rejected)

## 5. Documentation

- [x] 5.1 Update internals docs and source map
  - Evidence: docs/internals/api-reference.md, configuration.md, intent-mode.md, mcp-v2-settings-coverage.md, source-map.md (no test)
