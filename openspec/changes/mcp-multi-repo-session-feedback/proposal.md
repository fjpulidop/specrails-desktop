## Why

A real session drove a multi-repository change through the MCP alone. It worked, but it hit 28 issues and 12 open questions. The MCP never described the app's flow (Intent → Explore → Hand off/Delegate → deliver), so the agent skipped Intent. `intent_start` dropped the first message. A Hand off with nothing built failed after starting. Diffs and the review packet showed only the primary repository, and from the wrong base. CI repair failed in 0 s and left misleading delivery states. Several smaller gaps confused the agent.

## What Changes

- **Flow:** the server instructions and the `missions-and-intent` guide state the flow and the decision table (Intent / blueprint / specs), what Hand off really does, where verification comes from, spec modes and status fields, dependencies between specs, and OpenSpec repositories.
- **Intent:**
  - `intent_start` sends the message as the first turn.
  - An idle open Intent reads "waiting for your message".
  - A Hand off with nothing built is refused up front (app and MCP preview), and such a failure is diagnosed with the way on.
  - `intent_diff` covers every repository, and new files count their lines.
  - `intent_return` says it starts an agent turn.
  - A side question (`ask`) sees what the app records about the open Intent (repositories, branch, launch order), which the transcript does not show.
  - The Hand off preview names the repositories with no configured or detected check, before anything is spent.
- **Review:** the review packet measures an Intent delivery from the Intent's base. MCP `changes` on a group lists every repository.
- **Review packet:** a repository group's proof counts every repository's files and test files from its frozen base; a failed dependency install is a watch-out.
- **Run log:** a run across several repositories names each repository's worktree in its header.
- **Commits:** the Hand off commit is named after the Intent's OpenSpec change, not the first message.
- **CI repair:** refused up front, naming the repository, when one has no local check.
- **MCP:**
  - A repository group whose every repository has its pull request no longer offers or recommends creating one.
  - Duplicate remedies are merged.
  - `help describe` accepts short tool names.
  - The chosen language survives an MCP reconnect.
- **Projects:**
  - `projects add` says the project is ready (`provision` is optional) and names projects sharing its repositories.
  - In a multi-repository project, the primary repository is named after its folder.
- **OpenSpec:** each repository's change of a multi-repository Intent is archived when its run succeeds, not only the primary's.
- **Worktrees:** Specrails' own linked commands and skills are ignored while untracked.
- **Intent agent:** never cuts acceptance criteria without a decision, and asks one question per options card.

## Impact

- `server/mcp/v2/{instructions,guide}.ts`, `server/mcp/v2/tools/{missions,deliveries,projects,system}.ts`, `server/mcp/v2/core/{lang,decision-sources}.ts`, `server/mcp/v2/projectors/mission-state.ts`, i18n
- `server/modules/intent/{application,ports}.ts`, `adapters/bindings.ts`, `server/modules/recovery/domain.ts`
- `server/modules/delivery/runtime/{delivery-changes,rails-review-http,rails-launch-http}.ts`
- `server/modules/delivery/runtime/{rail-isolated-run-settlement,companion-openspec-archive}.ts`, `server/worktree-manager.ts`, `server/desktop-db.ts`, `server/modules/missions/runtime/agent-flow-prompt.ts`
- Follow-ups (not in this change):
  - Offer "deliver without local verification" for a run that cannot verify.
