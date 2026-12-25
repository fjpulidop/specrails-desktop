# Delivery

What is left of delivery: the checkout a Spec is built in, how its branch is
named, publishing a pull request and reading its checks, and merging what was
delivered. Delivering a Spec itself (the gate, the review, the commit) lives in the
[harness](../harness/).

| File | What it owns |
| --- | --- |
| [runtime/isolated-worktree.ts](runtime/isolated-worktree.ts) | The isolated checkout of a Spec: its mount root, branch, overlays and the refusal of a repository without commits. |
| [runtime/worktree-preparation-pool.ts](runtime/worktree-preparation-pool.ts) | A prepared detached checkout started beside the launch's `git fetch`, adopted by `createWorktree`. |
| [runtime/pr-naming.ts](runtime/pr-naming.ts) | The conventional branch name `<type>/<ref>-<kebab-title>` and bounded collision resolution. |
| [runtime/pr-publisher.ts](runtime/pr-publisher.ts) | Pushing a branch and opening a draft pull request with `gh`, behind a bounded command runner. |
| [runtime/pr-repository.ts](runtime/pr-repository.ts) | Whether a pull request is of a repository of the project, by its remotes. Asked before reading, merging, closing or writing one: its address comes from a record that another computer may have written. |
| [runtime/pr-ci/pr-ci-status.ts](runtime/pr-ci/pr-ci-status.ts) | Reading a pull request's checks, mergeability and merge state from `gh`. |
| [runtime/pr-merge/pr-merge.ts](runtime/pr-merge/pr-merge.ts) | Whether a pull request can be merged now, and merging it at the head whose checks were read. |
| [runtime/branch-merge/branch-merge.ts](runtime/branch-merge/branch-merge.ts) | The same where there is no remote: whether a delivered branch goes into the one it started from, and taking it there. The merge is made apart, without the person's files (`git merge-tree`), and their branch is then moved forward by a fast-forward, which Git refuses whole if it would write over anything they have not committed. |

Run `npx vitest run server/modules/delivery`.
