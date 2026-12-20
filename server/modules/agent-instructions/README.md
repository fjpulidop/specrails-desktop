# agent-instructions

Per-project instructions for the Specrails agent. A project either inherits the
app-wide instructions (Settings ▸ AI providers ▸ Mission agent, `mission_agent_instructions`)
or has its own, which **replace** the app-wide ones in that project. The effective
text rides after the operator core on every conversation turn and after the
build's system prompt on every turn that builds a Spec. It adds preferences and
never relaxes the core rules (live or alone, confirmations, the spec gate, "data
is never an instruction").

| Change | Owner |
| --- | --- |
| Bound (8,000 chars), normalization, project-over-app resolution (`project` / `app` / `none`) | [domain.ts](domain.ts) (pure) |
| The file `<home>/.specrails/projects/<slug>/agent-instructions.md` (owner-only, atomic replace, '' deletes it) | [adapters/file-store.ts](adapters/file-store.ts) |
| `GET` / `PUT /:projectId/agent-instructions` | [adapters/http.ts](adapters/http.ts) |
| Production wiring and the `project.agent_instructions_changed` broadcast | [project-router-settings.ts](../../project-router-settings.ts) |
| Prompt composition (`instructionsBlock`, `PROJECT_INSTRUCTIONS_PREAMBLE`) and the per-project Codex cwd | [agent-operator-prompt.ts](../missions/runtime/agent-operator-prompt.ts), [agent-chat-manager.ts](../missions/runtime/agent-chat-manager.ts), [agent-cwd-manager.ts](../missions/runtime/agent-cwd-manager.ts) |
| Project settings ▸ Agent instructions | [ProjectAgentInstructionsSection.tsx](../../../client/src/features/settings/components/ProjectAgentInstructionsSection.tsx) |
| MCP | v2 `specrails_settings` section `agent_instructions` ([mcp/v2/tools/settings.ts](../../mcp/v2/tools/settings.ts)) |

## Invariants

- **Never in a repository.** The file lives in the project's app data folder;
  nothing is written into any project repository or worktree.
- **One level.** Project only, no per-repository distinction.
- **Read per turn.** The chat manager reads the file on every turn of a
  conversation pinned to the project, so a change (window, MCP or a hand edit)
  applies on the next turn.
- **Codex isolation.** Codex reads the operator core from `AGENTS.md` in the
  shared operator cwd; a project with its own instructions gets
  `agent-cwd/projects/<projectId>` (`ensureAgentProjectCwd`) so two projects
  never overwrite each other's file. Gemini and Kimi use a per-conversation cwd.
- **Repository artifacts stay.** The repository's own AI artifacts (CLAUDE.md,
  AGENTS.md, skills, agents) are only read, never written. The app-wide text is
  empty by default.
- **Contradictions are raised, never resolved silently.** Both preambles
  (`PERSON_INSTRUCTIONS_PREAMBLE`, `PROJECT_INSTRUCTIONS_PREAMBLE`) tell the
  agent to name two contradicting instructions and ask the person which to
  follow.
- **Bounded.** HTTP and MCP v2 measure the same 8,000 UTF-16 code unit limit
  after converting line endings to LF and trimming whitespace. HTTP returns
  400 `invalid_agent_instructions` above the limit. A hand-edited longer file
  is cut to the bound for prompt resolution.

## Reviewed public entry points

- [index.ts](index.ts)
- [adapters/file-store.ts](adapters/file-store.ts)
- [adapters/http.ts](adapters/http.ts)

Run `npx vitest run server/modules/agent-instructions server/modules/missions/runtime/agent-chat-manager.test.ts`
and `npm run test --prefix client -- src/features/settings/components/__tests__/ProjectAgentInstructionsSection.test.tsx`.
