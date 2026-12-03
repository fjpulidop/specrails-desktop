## 1. Server

- [x] 1.1 `mission_agent_instructions` setting helpers in `desktop-db.ts` (trim, 8,000-character limit)
- [x] 1.2 `missionAgentInstructions` in `GET/PUT /api/settings`; MCP v2 settings key
- [x] 1.3 `buildOperatorSystemPrompt(instructions)` with the fixed preamble; cwd files take the built prompt
- [x] 1.4 The agent chat manager reads the setting each turn; tests

## 2. Client

- [x] 2.1 Settings card in Specrails Agents with a textarea, character count and save; registry entry; 8 locales; tests

## 3. Docs and checks

- [x] 3.1 Missions README, configuration guide
- [x] 3.2 Typecheck, missions and settings tests
