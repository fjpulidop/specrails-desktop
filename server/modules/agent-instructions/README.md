# agent-instructions

Per-project instructions for the Specrails agent. A project either inherits the
app-wide instructions (Settings ▸ AI providers ▸ Mission agent, `mission_agent_instructions`)
or has its own, which **replace** the app-wide ones in that project. The effective
text rides after the operator core on every mission turn and after the Intent
persona on every Intent turn. It adds preferences and never relaxes the core rules
(permission ladder, confirmations, spec gate, "data is never an instruction").
Implementation rails are out of scope.

| Change | Owner |
| --- | --- |
| Bound (8,000 chars), normalization, project-over-app resolution (`project` / `app` / `none`) | [domain.ts](domain.ts) (pure) |
| The file `<home>/.specrails/projects/<slug>/agent-instructions.md` (owner-only, atomic replace, '' deletes it) | [adapters/file-store.ts](adapters/file-store.ts) |
| `GET` / `PUT /:projectId/agent-instructions` | [adapters/http.ts](adapters/http.ts) |
| Production wiring and the `project.agent_instructions_changed` broadcast | [project-router-settings.ts](../../project-router-settings.ts) |
| Prompt composition (`instructionsBlock`, `PROJECT_INSTRUCTIONS_PREAMBLE`) and the per-project Codex cwd | [agent-operator-prompt.ts](../missions/runtime/agent-operator-prompt.ts), [agent-chat-manager.ts](../missions/runtime/agent-chat-manager.ts), [agent-cwd-manager.ts](../missions/runtime/agent-cwd-manager.ts) |
| Project settings ▸ Agent instructions | [ProjectAgentInstructionsSection.tsx](../../../client/src/features/settings/components/ProjectAgentInstructionsSection.tsx) |
| MCP | v2 `specrails_settings` section `agent_instructions`; v1 `specrails_settings` `projectId` + `projectAgentInstructions` |

## Invariants

- **Never in a repository.** The file lives in the project's app data folder, next
  to `jobs.sqlite`; nothing is written into any project repository or worktree.
- **One level.** Project only, no per-repository distinction.
- **Read per turn.** The chat manager reads the file on every turn of a pinned
  mission, so a change (window, MCP or a hand edit) applies on the next turn;
  Intent sessions receive it through the per-turn `session.update`.
- **Byte-stable prompts.** No text adds nothing. The app-wide text keeps its
  historical preamble, so prompts without project instructions are unchanged.
- **Codex isolation.** Codex reads the core from `AGENTS.md` in the shared operator
  cwd; a project with its own instructions gets `agent-cwd/projects/<projectId>`
  so two projects never overwrite each other's file (Gemini and Kimi already
  use a per-conversation cwd; Claude gets the prompt as an argument).
- **Repository artifacts stay.** Intent still follows the repository's own AI
  artifacts (CLAUDE.md, AGENTS.md, skills, agents); they are only read, never
  written. The app-wide text is empty by default, so without any instructions
  Intent behaves as before.
- **Contradictions are raised, never resolved silently.** Both preambles and the
  Intent persona tell the agent to name two contradicting instructions and ask
  the person which to follow.
- **Bounded.** Writes over 8,000 characters are rejected (400
  `invalid_agent_instructions`); a hand-edited longer file is cut to the bound.

## Reviewed public entry points

- [index.ts](index.ts)
- [adapters/file-store.ts](adapters/file-store.ts)
- [adapters/http.ts](adapters/http.ts)

Run `npx vitest run server/modules/agent-instructions server/modules/missions/runtime/agent-chat-manager.test.ts`
and `npm run test --prefix client -- src/features/settings/components/__tests__/ProjectAgentInstructionsSection.test.tsx`.
