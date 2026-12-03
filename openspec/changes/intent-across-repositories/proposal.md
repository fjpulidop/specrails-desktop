## Why

A solution often spans several repositories of a project: for example a backend endpoint, a tool that calls it, and an admin screen. An Intent could work in ONE repository only, with one worktree, one branch and one delivery. The agent therefore built only the first part and sent the person to start separate Intents or specs for the rest, losing the holistic design. Shipping such a solution also needs an explicit order: some pull requests must merge (and deploy) before others.

## What Changes

- **Several repositories per Intent.** An Intent owns one worktree per repository it needs, all on the same branch. They come from the intent card's `repositoryIds` when it starts, or are added on demand by the agent (`intent_add_repository`). The session runs in the primary's (or first) worktree, and the turn note, the persona and the policy hook cover every worktree.
- **Launch order.** The agent records which repositories' pull requests must merge before others (`intent_launch_order`), validated with no cycles.
- **Hand-off.** Every worktree is frozen and launched as ONE repository group, where each repository's child delivery adopts its own worktree. Each repository keeps its own OpenSpec change, active in its PR. Each PR names its sibling PRs and what it must merge after.
- **Merge order enforced.** A local merge or publish of a repository before its dependencies is refused (409 `launch_order_blocked`) unless forced. Shipping the group merges in dependency order.
- **MCP parity.**
  - v1: `intent_add_repository` and `intent_launch_order` for the in-app agent.
  - v2: the same actions, plus `intent_start options.repositories`.
  - Explore passes the card's repositories.
  - `deliveries decide options.force` overrides the order.
- **App.**
  - Explore with several repositories shows "Works in A, B, C".
  - The decision card offers "Ship it anyway" on an out-of-order merge.
  - The closing card lists one PR per repository.

## Impact

- `server/modules/intent/*` (domain, application, ports, bindings, sqlite, http), `server/db/migrations.ts` (104)
- `server/modules/delivery/runtime/{flow-worktree-handoff,multi-repo-execution,multi-repo-execution-store,multi-repo-delivery,rail-launch-run,rail-isolated-launch-allocation,rail-isolated-run-settlement,pr-body}.ts`, `adapters/decisions/{contracts,create}.ts`, `rails-review-http.ts`
- `server/modules/agent-policy` (run directories), `server/modules/missions/runtime/{agent-chat-manager,agent-flow-prompt,flow-turn-context}.ts`
- `server/mcp/tools/missions.ts`, `server/mcp/v2/tools/{missions,deliveries}.ts`, i18n
- Client: intent entry card, intent-draft card, decision card, delivered card, locales
- Known limit: the Intent → Spec archive step archives the primary repository's change only; other repositories' changes stay active in their PRs.
