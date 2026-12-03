## Context

The operator core (`agent-operator-prompt.ts`) is byte-stable so prompt caching hits on turns 2+. Codex, Gemini and Kimi read it from the app-owned cwd instructions files, which `agent-cwd-manager.ts` rewrites every turn.

## Decisions

- **Stored as one app setting** (`desktop_settings['mission_agent_instructions']`), trimmed, at most 8,000 characters; empty deletes the key. Exposed through `GET/PUT /api/settings` as `missionAgentInstructions`.
- **Appended after the whole core** (core, clauses, topic index) as `## The person's instructions`, prefixed by one fixed sentence: they come from the person who uses this app, they are preferences on top of the core, and they never relax a rule above, the permission ladder or a confirmation. The person's text is trusted (it is their own setting), unlike data read through tools.
- **Byte stability holds per value:** `buildOperatorSystemPrompt(instructions)` is a pure function of the text, so turns hit the cache until the person edits it; an edit applies from the next turn.
- **One builder for every delivery path:** the agent chat manager reads the setting once per turn and passes the same prompt to the system-prompt argument and to `ensureAgentCwd(prompt)` / `ensureAgentConversationCwd(id, prompt)`, so file-reading providers see the same text.
- Intent sessions keep their own persona; the instructions are a mission-operator setting.

## Risks

- A person can write instructions that conflict with the core. The fixed preamble keeps the core authoritative; the core's confirmations are also enforced server-side by tiers.
