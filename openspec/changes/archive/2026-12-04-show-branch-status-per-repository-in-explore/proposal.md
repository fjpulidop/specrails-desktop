# Proposal

## Why

An Explore (Intent) session can span several repositories, but its panel showed and copied one branch (`flow.branch`). Users could not see which repositories take part or which branch belongs to each, nor tell a pending branch from a repository that has not joined.

## What Changes

- The Intent panel lists every participating repository by name: the session's own repository first, then its companions. The primary row is always shown, including in a single-repository session.
- Each row shows the repository's confirmed branch with its own copy action, or a localized "Pending" label with no copy action when the branch is not yet confirmed.
- Rows are keyed by repository id, so two repositories with the same branch name stay distinct. `flow.branch` is used only for the primary repository, never as a fallback for companions.
- The copy action's accessible name includes the repository name and the branch.
- A new pure helper, `flowBranchMembers`, derives the rows; it is unit tested.
- New strings (`git.copyBranchOf`, `flow.panel.branchPending`) are added to English and Spanish and translated into the six other supported locales (de, fr, it, ja, pt, zh).
- Per the follow-up requests, two pre-existing missing `prCard` keys in `agent.json` and the missing local-integration status strings in `common.json` and `dashboard.json` are translated, to restore locale parity.

## Capabilities

### New Capabilities
- `explore-branch-status`: per-repository branch status, pending state and copy actions on the Explore (Intent) panel, with the localized strings that support them.

### Modified Capabilities

## Impact

- Client only: `client/src/features/intent/components/IntentStripControls.tsx`, intent tests, and the locale catalogs under `client/src/locales/`.
- No server, API or database change.
