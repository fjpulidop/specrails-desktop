# Design

## Context

The Intent panel (`IntentPanel`) rendered one copyable `flow.branch`. The session already carries `companions[]` with a `repositoryId` and `branch` each, and `flowApi.repositories(projectId)` lists repository names. See proposal.md.

## Goals / Non-Goals

**Goals:**
- Derive rows with a pure function `flowBranchMembers(flow, repositories)`: primary first (id from `flow.repositoryId`, else the primary repository, else `'primary'`), then companions, skipping duplicate ids; empty branch becomes `null` (pending).
- Key rows by repository id; the panel recomputes via `useMemo` on `flow`, so session updates refresh a mounted card.

**Non-Goals:**
- No change to branch creation, retry, delivery or discard behaviour; the close and discard dialogs still receive `flow.branch`.
- No server or API change.

## Blast radius

- `client/src/features/intent/components/IntentStripControls.tsx`: replaces the single branch display with per-repository rows, adds `flowBranchMembers`, pending state and per-row copy.
- `client/src/features/intent/__tests__/intent-branch-members.test.ts`: new unit tests for `flowBranchMembers`.
- `client/src/features/intent/__tests__/intent-mode.test.tsx`: UI tests for rows, pending to confirmed update, accessible names and copy.
- `client/src/locales/en/agent.json`: adds `git.copyBranchOf` and `flow.panel.branchPending`.
- `client/src/locales/es/agent.json`: Spanish for the same strings.
- `client/src/locales/de/agent.json`: German translation of the new strings and the two missing `prCard` keys.
- `client/src/locales/fr/agent.json`: same for French.
- `client/src/locales/it/agent.json`: same for Italian.
- `client/src/locales/ja/agent.json`: same for Japanese.
- `client/src/locales/pt/agent.json`: same for Portuguese.
- `client/src/locales/zh/agent.json`: same for Chinese.
- `client/src/locales/de/common.json`: missing local-integration status translation, for parity.
- `client/src/locales/fr/common.json`: same for French.
- `client/src/locales/it/common.json`: same for Italian.
- `client/src/locales/ja/common.json`: same for Japanese.
- `client/src/locales/pt/common.json`: same for Portuguese.
- `client/src/locales/zh/common.json`: same for Chinese.
- `client/src/locales/de/dashboard.json`: missing keys surfaced by the parity check, translated.
- `client/src/locales/fr/dashboard.json`: same for French.
- `client/src/locales/it/dashboard.json`: same for Italian.
- `client/src/locales/ja/dashboard.json`: same for Japanese.
- `client/src/locales/pt/dashboard.json`: same for Portuguese.
- `client/src/locales/zh/dashboard.json`: same for Chinese.

## Rejected alternatives

None were recorded. The code keeps `flow.branch` only for the primary row and does not use it as a fallback.

## Assumptions

- The Intent text said the card change was scoped to `IntentStripControls.tsx` and `es/agent.json`. The later requests (2026-12-04 16:25, 16:35, 16:36, 16:44 UTC) asked for all other locales, the `prCard` keys and the `common.json` strings, so that scope is superseded.
- The exact keys added to `common.json` and `dashboard.json` were taken from the requests (local-integration status, locale parity) and not checked key by key, because no diff tool was available.
- The spec #6 scope correction mentioned at 17:24 UTC is not part of this repository's diff.
- Companions are assumed to appear on `flow.companions` as soon as they join; the code shows them from there.
