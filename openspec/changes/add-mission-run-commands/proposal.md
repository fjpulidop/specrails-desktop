## Why

When a mission's agent needs the person to run something on their machine (`brew install swiftlint` so an
iOS build can lint), it writes the command inline and the person copies it to a terminal by hand. Claude
Code shows such commands in a box with Run and Copy; Specrails should too, in its own terminal panel.

## What Changes

- **Run on shell blocks**: a fenced `bash`/`sh`/`zsh`/`shell`/`console` block holding exactly one command
  gets a Run button beside Copy in a mission reply. Run opens a new terminal of the mission's project in the
  bottom panel, named after the command, types the command and starts it; the person sees the output and
  answers its prompts. Only on the person's click; never for a script of several lines.
- **Where it runs**: the mission's active Intent worktree, else the project. The server decides from the
  mission (`POST /api/projects/:id/terminals` with `conversationId`); a path from the client is never used.
- **Agent guidance**: the mission and Intent personas put a command the person must run alone in a fenced
  `bash` block, one per block, never only inline.

## Capabilities

### New Capabilities
- `mission-run-commands`: commands in a mission reply the person can run with one click.

## Impact

- Client: `AgentMessage` code blocks (`RunCommandButton`), `lib/run-command.ts`, `MissionCommandContext`
  around the conversation, `TerminalsContext.create/createAndType` take `conversationId`; strings in 8
  locales.
- Server: `project-router-terminals.ts` (`conversationId` → Intent worktree); operator core and Intent persona.
