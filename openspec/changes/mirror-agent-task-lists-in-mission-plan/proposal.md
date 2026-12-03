## Why

A mission's plan lagged behind the agent: it appeared late and then jumped to all steps completed at once. Claude's CLI now keeps its task list with `TaskCreate` / `TaskUpdate` (one task per call), which Specrails did not read, and Codex's `update_plan` (`turn/plan/updated`) was dropped by Core. Agents then fell back to an occasional `specrails_missions plan` call, usually batched at the end.

## What Changes

- Mirror Claude's `TaskCreate` / `TaskUpdate` calls live into the mission plan, folded per mission (create adds a pending step, the create result names the task id, update moves a status or removes a deleted task, a create after a finished list starts a new plan).
- Read Codex's `update_plan` as a whole-list todo tool on every Codex path: Core sessions (Core change) and Desktop's app-server session report `turn/plan/updated` as an `update_plan` tool call; `codex exec --json` reports its `todo_list` item the same way.
- The legacy Claude event stream carries the full tool input, so todo tools are parsed there too; a call seen on both streams is applied once.
- The Intent persona and the per-turn Intent note ask for one step at a time: `in_progress` right before a step starts, `completed` the moment it ends, never all at the end; the agent's own task list is preferred over the MCP plan action.
- Each turn's user message carries the plan that is still open, so the agent resumes it as the person sees it.
- A plan update no longer marks the mission unread.

## Impact

- `server/modules/missions/runtime/mission-plan.ts`, `mission-session-projector.ts`, `agent-chat-manager.ts`, `agent-flow-prompt.ts`
- `server/providers/claude-adapter.ts`, `codex-adapter.ts`, `codex-live-session.ts`, `server/providers/types.ts` (optional full `input` on `tool-use`)
- `client/src/features/missions/context/agent-chat/useAgentWsEvents.ts`
- specrails-core: `src/agent-runtime/session/drivers/codex/translator.ts`
