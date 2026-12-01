## 1. Plan sources

- [x] 1.1 Fold Claude TaskCreate/TaskUpdate into the plan (`planFromTodoCall`), deduped by tool-use id
- [x] 1.2 Read Codex `update_plan` (`plan` key) as a whole-list tool
- [x] 1.3 Core: report `turn/plan/updated` as an `update_plan` tool call
- [x] 1.5 Desktop Codex app-server session (`turn/plan/updated`) and `codex exec` (`todo_list` item) report `update_plan`
- [x] 1.4 Legacy Claude stream: full tool input on `tool-use`; create result on `tool-result`

## 2. Agent guidance

- [x] 2.1 Persona and Intent turn note: one step at a time, prefer the own task list
- [x] 2.3 Plain missions: plan pacing turn note; plan action reply names the next step and flags steps closed at once
- [x] 2.2 Open plan rides each turn's user message (`missionPlanNote`)

## 3. Client

- [x] 3.1 Plan rows never mark a mission unread

## 4. Verification

- [x] 4.1 Unit tests (mission plan, Codex translator)
- [ ] 4.2 Verify in the dev app with a multi-step mission
