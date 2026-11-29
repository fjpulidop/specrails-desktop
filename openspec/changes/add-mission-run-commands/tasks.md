## 1. Client

- [x] 1.1 `runnableCommand` (shell languages, one command, prompt stripped) with tests
- [x] 1.2 Run beside Copy in `AgentMessage` code blocks; `MissionCommandContext`; opens the panel (with tests)
- [x] 1.3 `TerminalsContext.create/createAndType` take `conversationId`; 8 locales

## 2. Server

- [x] 2.1 `POST /terminals` `conversationId` → active Intent worktree, else project; never a client path (with tests)
- [x] 2.2 Operator core and Intent persona: commands for the person in their own `bash` block

## 3. Verification

- [x] 3.1 Suites, typecheck, audits
