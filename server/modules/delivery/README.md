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
| [runtime/pr-repository.ts](runtime/pr-repository.ts) | Whether a pull request is of a repository of the project, by its remotes. Asked before reading, merging, closing or writing one: its address comes from a record that another computer may have written. Also whether `gh` can open the ones of a repository. |
| [runtime/pr-ci/pr-ci-status.ts](runtime/pr-ci/pr-ci-status.ts) | Reading a pull request's checks, mergeability and merge state from `gh`. |
| [runtime/pr-merge/pr-merge.ts](runtime/pr-merge/pr-merge.ts) | Whether a pull request can be merged now, and merging it at the head whose checks were read. |
| [runtime/branch-merge/branch-merge.ts](runtime/branch-merge/branch-merge.ts) | The same where there is no remote: whether a delivered branch goes into the one it started from, and taking it there. The merge is made apart, without the person's files (`git merge-tree`), and their branch is then moved forward by a fast-forward, which Git refuses whole if it would write over anything they have not committed. |

## When a branch does not go out

There are two kinds, and what comes next depends on which:

- **What it needs is not there now**: the network, a session of git or `gh`, a key
  that nobody unlocks to sign, GitHub itself. What git or `gh` said is read in
  [`delivery-failure.ts`](../../delivery-failure.ts), and the harness asks for the
  delivery again by itself. The work stays committed on its branch, and nothing is
  committed without the signature that the repository asks for.
- **Its repository does not let it through** (`isRefused`): a hook of its own, a file
  that is too big. Pushing the same again changes nothing, so what was said goes to
  the agent.

The words do not tell them apart: the tests that a hook runs may say "Connection
refused" too. So when a push fails the remote is asked again without the hook and
sending nothing (`git push --dry-run --no-verify`), and what it answers decides. A
push that said nothing for two minutes, with its remote there, was running its hook: it is
pushed once more, and may be silent for twenty.

Pull requests are opened on GitHub, or on the server of a company that has it. Of any
other repository `gh` asks for a session, where signing in opens nothing: that is read
from where its branches are pushed, and the branch is what is delivered. A repository
without an `origin` has nowhere to push to: its work stays on its branch, here.

Run `npx vitest run server/modules/delivery`.
