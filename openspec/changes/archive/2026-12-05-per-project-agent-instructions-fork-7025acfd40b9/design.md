# Design

## Context

See proposal.md. Global mission-agent instructions (`mission_agent_instructions`) already exist in the desktop DB; Intent got none. This change adds a hexagonal module `server/modules/agent-instructions` (pure domain, file-store adapter, HTTP adapter) wired in `project-router-settings.ts`, consumed by the missions runtime prompt composition and by MCP v1/v2 through the HTTP route. Resident Core sessions receive instruction changes through `session.update`, and Intent receives instructions through the Core session system prompt for every driver.

## Goals / Non-Goals

**Goals:** per-project instructions outside repositories; replace-global semantics; mission and Intent application on the next turn; settings UI and MCP parity with identical validation.

**Non-Goals:**
- Implementation rails do not receive the instructions; no delivery code consumes the resolver (no dedicated rail regression test exists).
- No per-repository distinction.
- No database migration.

## Decisions

- File `agent-instructions.md` in the project app-data folder, atomic owner-only replace; empty deletes. Directory components and the file are checked with `lstat`, the file is opened with `O_NOFOLLOW`; links and non-regular entries are rejected. Only ENOENT counts as a successful clear.
- Read per turn so MCP, window or hand edits apply on the next turn.
- Normalization (LF, trim, 8,000 UTF-16 units) lives in the domain and is reused by HTTP and MCP v2.
- Project preamble distinct from the app-wide preamble. The mission operator prompt without instructions keeps its bytes; the Intent persona and both preambles carry the conflict-escalation rule (accepted decision of 22:18 UTC), so the Intent prompt and the inherited app-wide preamble text differ from before.
- Core sessions: for Codex, Gemini and Kimi the static operator core stays in the cwd file and the preferences ride the Core session `systemPrompt`; Intent turns send persona plus instructions as the session system prompt.
- Prompt update wait: the runner records a pending prompt (`pendingPrompt` with its text) before `session.update`, whenever a prompt change is requested, even if the snapshot already shows the same text, because another update may still be deferred. If the update is deferred it waits until a `session.updated` event with outcome `applied` carries exactly that prompt text; an unrelated applied update does not release it. Stop cancels the wait and the turn is not sent. An empty prompt clears, including over a deferred prompt (snapshot phase `background` or `turn`).
- Codex per-project cwd `agent-cwd/projects/<projectId>` only when the project has own instructions. The opening metadata records `operatorProjectId`; a mismatch on resume raises `SessionCwdMismatchError` and a new generation (seeded with history) opens.
- MCP v2 change always asks for confirmation (`project_agent_instructions_change` risk); MCP goes through the HTTP route. In v1 the project write is settled before other app settings are committed.
- Settings section binds every fetch, save, removal confirmation and retry to the project that started them via a request version. A failed initial load leaves no view and renders a `LoadError` with retry (the card never shows an empty editor); retry reloads the current project. Clearing the editor and saving goes through the removal confirmation.

## Blast radius

- `client/src/features/settings/components/__tests__/ProjectAgentInstructionsSection.test.tsx`: UI tests for instructions creation, confirmed removal and fallback, late save, failed load with retry after switching, over-limit blocking, and external refresh.
- `client/src/features/settings/components/project-settings-sections.tsx`: registers the new section.
- `client/src/features/settings/components/ProjectAgentInstructionsSection.tsx`: new settings section component with project-bound requests and load error/retry.
- `client/src/features/settings/lib/project-settings-section-ids.ts`: new section id.
- `client/src/features/settings/lib/settings-registry.ts`: registry entry for the section.
- `client/src/locales/de/commands.json`: localized command strings.
- `client/src/locales/de/settings.json`: localized section strings.
- `client/src/locales/en/commands.json`: command strings.
- `client/src/locales/en/settings.json`: section strings.
- `client/src/locales/es/commands.json`: localized command strings.
- `client/src/locales/es/settings.json`: localized section strings.
- `client/src/locales/fr/commands.json`: localized command strings.
- `client/src/locales/fr/settings.json`: localized section strings.
- `client/src/locales/it/commands.json`: localized command strings.
- `client/src/locales/it/settings.json`: localized section strings.
- `client/src/locales/ja/commands.json`: localized command strings.
- `client/src/locales/ja/settings.json`: localized section strings.
- `client/src/locales/pt/commands.json`: localized command strings.
- `client/src/locales/pt/settings.json`: localized section strings.
- `client/src/locales/zh/commands.json`: localized command strings.
- `client/src/locales/zh/settings.json`: localized section strings.
- `docs/internals/api-reference.md`: documents the new routes.
- `docs/internals/configuration.md`: documents the setting and storage.
- `docs/internals/intent-mode.md`: Intent now receives effective instructions.
- `docs/internals/mcp-v2-settings-coverage.md`: coverage of the new v2 section.
- `docs/internals/source-map.md`: regenerated for new files.
- `server/mcp/tools/app-settings.local.test.ts`: v1 MCP read/write tests and mixed-request rejection tests that assert other app settings are preserved.
- `server/mcp/tools/app-settings.ts`: v1 `projectAgentInstructions` get/set, project write settled first.
- `server/mcp/tools/wire-briefs.ts`: brief for the new v1 field.
- `server/mcp/v2/i18n/de/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/i18n/en/settings.json`: MCP v2 strings.
- `server/mcp/v2/i18n/es/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/i18n/fr/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/i18n/it/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/i18n/ja/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/i18n/pt/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/i18n/zh/settings.json`: MCP v2 localized strings.
- `server/mcp/v2/tools/settings.test.ts`: v2 section tests for confirmation, precedence, and the shared normalized length boundary with HTTP.
- `server/mcp/v2/tools/settings.ts`: v2 `agent_instructions` section using the domain normalization, with confirmation risk.
- `server/modules/agent-instructions/adapters/file-store.test.ts`: file store tests including link rejection.
- `server/modules/agent-instructions/adapters/file-store.ts`: file store adapter with link checks and ENOENT-only clear.
- `server/modules/agent-instructions/adapters/http.test.ts`: HTTP adapter tests for mounted PUT/GET, project-scoped broadcast, normalization, precedence, and failed clear.
- `server/modules/agent-instructions/adapters/http.ts`: GET/PUT routes.
- `server/modules/agent-instructions/domain.test.ts`: domain tests.
- `server/modules/agent-instructions/domain.ts`: pure rules and shared normalization.
- `server/modules/agent-instructions/index.ts`: public API.
- `server/modules/agent-instructions/README.md`: module guide, states prompt compatibility accurately.
- `server/modules/architecture.test.ts`: dependency rule for the new module.
- `server/modules/boundaries.json`: reviewed boundary entry.
- `server/modules/missions/README.md`: documents prompt composition.
- `server/modules/missions/runtime/agent-chat-manager.test.ts`: per-turn instruction, resident session and Codex cwd tests; fixture types fixed.
- `server/modules/missions/runtime/agent-chat-manager.ts`: reads instructions per turn; delivers preferences through the Core system prompt for file-reading drivers and Intent; per-project Codex cwd.
- `server/modules/missions/runtime/agent-cwd-manager.test.ts`: per-project Codex cwd tests.
- `server/modules/missions/runtime/agent-cwd-manager.ts`: per-project Codex cwd.
- `server/modules/missions/runtime/agent-flow-prompt.test.ts`: Intent persona tests.
- `server/modules/missions/runtime/agent-flow-prompt.ts`: Intent persona contradiction rule.
- `server/modules/missions/runtime/agent-operator-prompt.test.ts`: preamble tests.
- `server/modules/missions/runtime/agent-operator-prompt.ts`: project preamble and `instructionsBlock`.
- `server/modules/missions/runtime/core-session-runner.test.ts`: tests that the turn waits for a deferred prompt update, can be stopped while waiting, and waits for a deferred clear over a pending prompt.
- `server/modules/missions/runtime/core-session-runner.ts`: system prompt addendum, `operatorProjectId` metadata, cwd mismatch error, pending-prompt wait matched by prompt text.
- `server/modules/missions/runtime/mission-flow-turns.test.ts`: Resident Codex and Intent session open/update tests for project precedence, edits, and fallback.
- `server/project-router-settings.ts`: wires the module and broadcast.
- `server/types.ts`: adds the `project.agent_instructions_changed` event type.

## Rejected alternatives

None were recorded. (Writing instructions into repositories was ruled out by the intent constraint.)

## Assumptions

- `server/types.ts` is assumed to hold the WS event type for the broadcast.
- The summary mentions "Settings ▸ Agentes de Specrails"; the code names it Settings ▸ AI providers ▸ Mission agent. The code wins.
- Superseded: the intent constraint "Without instructions the prompt stays identical to today's" no longer holds for the conflict-escalation wording, per 2026-12-04 22:18 UTC "Cuando dos instrucciones se contradicen ... el agente no elige: nombra ambas y pregunta". Only the mission operator prompt without instructions remains byte-identical; the Intent persona and the app-wide preamble changed.
- Superseded: the intent problem statement that global instructions do not reach Intent, per 2026-12-04 22:07 UTC "Intent recibe las mismas instrucciones que la misión", refined 22:18 UTC "Intent recibe las instrucciones efectivas del proyecto".
- Questions about MCP v1 vs v2 (22:26, 22:27 UTC) were informational and produced no code.
- `mission-flow-turns.test.ts` asserts the Intent system prompt sent to Core for Claude, Codex, Gemini and Kimi using a fake Core host. Live provider responses are outside that harness.
- The Intent tests in `mission-flow-turns.test.ts` cover instruction delivery through Intent sessions. The rail exclusion is evidenced by the resolver's call sites in the missions runtime.
