## 1. Intent domain and storage
- [x] 1.1 `companions` and `launchOrder` on the Intent (migration 104); `companion-reserved`, `launch-order-set`; validation and waves
- [x] 1.2 Start with several repositories; add one on demand; same branch; spec `repositoryIds`

## 2. Agent
- [x] 2.1 Turn note lists every worktree and the launch order; persona "Several repositories"
- [x] 2.2 Policy hook run directories (`runDirs`)

## 3. Hand-off and delivery
- [x] 3.1 Freeze every worktree; launch one group; each child adopts its own worktree
- [x] 3.2 Each repository keeps its OpenSpec change (settlement allows it)
- [x] 3.3 PR body: sibling PRs and "Merge after"
- [x] 3.4 Merge/publish order enforced (409 `launch_order_blocked`), ordered group merge, `force`

## 4. Parity and UI
- [x] 4.1 MCP v1/v2 actions, `intent_start options.repositories`, explore passes `repositoryIds`, deliveries `options.force`
- [x] 4.2 App: entry card, decision card force, delivered card per repository

## 5. Verification
- [x] 5.1 Unit and integration tests (application, domain, delivery group with real git, PR body, hand-off flow)
- [x] 5.0 Back to Intent and Relaunch return every repository's worktree in one transaction
- [x] 5.2 Dev app: a multi-repository Intent end to end (3 repos: one group, ready for review; out-of-order merge refused; group merged in order)
