# Tasks

## 1. Repository rows

- [x] 1.1 Add pure `flowBranchMembers` (primary first, companions deduplicated, empty branch is pending, id as name fallback)
  - Evidence: client/src/features/intent/components/IntentStripControls.tsx, client/src/features/intent/__tests__/intent-branch-members.test.ts (asserts pending member, shared branch, null primary, id fallback)
- [x] 1.2 Render per-repository rows with a per-row copy action, Pending text without a copy control, and the repository name in the accessible name
  - Evidence: client/src/features/intent/components/IntentStripControls.tsx, client/src/features/intent/__tests__/intent-mode.test.tsx (asserts accessible name "Copy branch name of App: feat/7-calm-dashboard", pending row has no branch button)
- [x] 1.3 Update a mounted panel when a pending branch is confirmed, keeping the other row's branch
  - Evidence: client/src/features/intent/__tests__/intent-mode.test.tsx (asserts pending disappears, rows[1] shows branch and copies it)

## 2. Localization

- [x] 2.1 Add `git.copyBranchOf` and `flow.panel.branchPending` in English and Spanish
  - Evidence: client/src/locales/en/agent.json, client/src/locales/es/agent.json (English by the UI tests; all eight locales by the `[spec:explore-branch-status/localized-branch-strings]` test in client/src/features/intent/__tests__/intent-branch-members.test.ts)
- [x] 2.2 Translate the new strings and the two missing `prCard` keys into de, fr, it, ja, pt, zh
  - Evidence: client/src/locales/{de,fr,it,ja,pt,zh}/agent.json (checked by the repo's locale parity test, per the session; the new strings also by `[spec:explore-branch-status/localized-branch-strings]` in client/src/features/intent/__tests__/intent-branch-members.test.ts)
- [x] 2.3 Translate the missing local-integration status and other parity keys in `common.json` and `dashboard.json` for the six locales
  - Evidence: client/src/locales/{de,fr,it,ja,pt,zh}/common.json and dashboard.json (checked by the repo's locale parity test, per the session)
