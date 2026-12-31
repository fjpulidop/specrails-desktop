# Git invocations: optional locks, index.lock and prompt diff limits

Specrails runs `git` constantly: in the person's checkouts (the git bar, checkout
preflight) and in a Spec's checkouts while an agent is working there (measuring
what changed, delivery, release). Three
shared helpers in `server/util/` keep those calls from getting in the agent's or
the person's way.

## Reads never take optional locks — `git-invocation.ts`

`git status`, `git diff` and similar reads refresh the index as a side effect and
write that refresh back under `index.lock`. A Specrails poll landing while an
agent runs `git add`/`git commit` in the same worktree could make the agent's
command fail with "index.lock: File exists".

`isReadOnlyGitInvocation(args)` classifies an argv (global options such as
`-c k=v`, `-C dir`, `--literal-pathspecs` are skipped). `gitInvocationEnv(env, args)`
adds `GIT_OPTIONAL_LOCKS=0` for a read and returns the env untouched for a write.
The classifier is conservative: unknown subcommands, and known ones used in a
writing form (`branch -D`, `config k v`, `symbolic-ref HEAD <ref>`, `stash push`),
count as writes. `merge-tree` and `stash create` count as reads (they write
objects, never refs or the index).

Every git spawn routes its env through it:

| Spawn | File |
| --- | --- |
| Bounded exec (`runBounded`/`execBounded`, whenever the command is `git`) | `server/util/bounded-exec.ts` |
| Delivery `GitRunner` (`defaultGitRunner`) | `server/worktree-manager.ts` |
| PR/remote exec (`createBoundedExec`) | `server/modules/delivery/runtime/pr-publisher.ts` |
| Git bar and checkout | `server/project-git.ts` |
| MCP Git diagnostics (`specrails_integrations` `git_*`) | `server/git-diagnostics.ts` |
| Code explorer ignore probe | `server/modules/code/runtime/code-explorer-router.ts` |
| Code explorer reading a commit (`ls-tree`, `cat-file`) | `server/modules/code/runtime/code-at.ts` |
| Sync probes (repository identity, verification suggestions) | `project-repositories.ts`, `agent-runtime/runtime/agent-runtime-verification-suggestions.ts` |

Write paths (clone, push, commit) are unaffected by design.

What a build starts from ([build-base.ts](../../server/build-base.ts)) is read through the
`GitRunner`, in the person's folder, without moving it. While a mission defines, `git fetch
origin` runs there at most every ten minutes, and not when anybody has fetched since; one that
fails is not tried again for an hour. It only moves `refs/remotes/origin/*`, as the fetch before
every build does.

## The settings of the computer are read — `gitExecEnv`

`gitExecEnv()` (the git bar, the Git diagnostics and the Code section, in
`server/modules/code/runtime/file-provenance.ts`) overrides what a repository could
set to run a program of its own: `core.fsmonitor`, `core.hooksPath` and the `ext`
protocol. The rest stays as the person's Git has it, with the settings of the whole
computer: Git for Windows keeps there how lines end (`core.autocrlf`) and the filters
of large files. With `GIT_CONFIG_NOSYSTEM`, files that nobody has touched look
changed, and switching branch is refused or writes them wrong. A test that runs Git
beside it has to read the same settings.

## index.lock awareness — `git-index-lock.ts`

- **Live lock.** A `status` through the `GitRunner`, the git bar and the
  MCP `git_status`/`git_diff` diagnostics first waits up to 1 s (50 ms polls) for
  an existing `index.lock` to go away, so it reads the settled index instead of
  a half-staged commit.
- **Stale lock.** The same lock (inode + mtime) that survives the full wait is
  remembered (bounded, 64 entries) and later reads do not wait for it again; a
  different lock gets its own wait.
- **Messages.** A git write that fails on the lock gets an explanation appended
  to its stderr (lock path, how long it has been unchanged, that Specrails never
  deletes it). The diagnostics result carries `indexLock` (`path`, `stale`,
  `ageMs`, `note`).
- The lock path is resolved from the filesystem (`.git` directory or a linked
  worktree's `gitdir:` file); no git process is spawned. Specrails never removes
  a lock.

## Fair diff size limits for prompts — `diff-prompt-budget.ts`

`truncateDiffForPrompt(diff, budget)` splits a unified diff at `diff --git`
boundaries, gives every file an equal share, redistributes what small files do
not need (`allocateBudgetFairly`), clips each oversized file on a line boundary
with a `…(diff truncated, N characters omitted)` marker and ends with a summary
(`N of M files truncated, K omitted`). The result never exceeds the limit. A
lockfile can therefore no longer hide every other change.

Desktop consumer: the file-story summary patch/excerpt
(`code/runtime/file-story.ts`). The Spec reviewer gets the diff as a file in the
Spec's folder, not inside its prompt. Any new prompt that embeds a diff must use
this helper rather than `slice`.
