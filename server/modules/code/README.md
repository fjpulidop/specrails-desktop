# code

The project's Code section on the server: the file tree, find and search,
reading and saving a file, per-file AI summaries, the per-file construction
story (which Spec touched a file, with its diff) and the code activity list.
Mounted per project, and per repository in multi-repository projects, by
[project-router.ts](../../project-router.ts).

## Where to change behavior

| Change | Owner |
| --- | --- |
| `…/code/tree`, `find`, `search`, `GET`/`PUT file`, `summary`, `file/story`, `file/story/explain`, `file/regenerate-summary`, `activity`, `provenance`, `diff` | [runtime/code-explorer-router.ts](runtime/code-explorer-router.ts) |
| What of a repository may be read and how: the deny-list (`isDeniedRelPath`), path safety (`resolveSafePath`), git-ignored filtering, bounded reads, the bounded walk of a folder | [runtime/code-files.ts](runtime/code-files.ts) |
| Literal search over the whole repository: `git grep` first (tracked files and new ones that are not ignored, repositories inside it too), a bounded walk in a folder without Git; what was left out, and why; `a|b` looked for by parts when nobody wrote it that way | [runtime/code-search.ts](runtime/code-search.ts) |
| The files of a repository as they are in one of its commits, with nothing checked out (`at=build`) | [runtime/code-at.ts](runtime/code-at.ts) |
| `GET /:projectId/code/activity` (paged by cursor) | [runtime/code-activity.ts](runtime/code-activity.ts) |
| `GET /:projectId/code/discover` (find / search; used by MCP v2 and the mission composer) | [runtime/project-code-discovery.ts](runtime/project-code-discovery.ts) |
| `file_provenance`: working-tree snapshots, diffs, patch excerpts, reads by Spec and by path; `gitExecEnv` | [runtime/file-provenance.ts](runtime/file-provenance.ts) |
| The construction story read model and `file_story_contributions` (columns added by `migrateFileStoryMetadata`) | [runtime/file-story.ts](runtime/file-story.ts) |
| The on-demand "Explain" paragraph of a story card | [runtime/file-story-manager.ts](runtime/file-story-manager.ts) |
| File summaries: watcher, scheduler, monthly budget, storage in `.specrails/file-summaries` (`repositorySummaryRoot` for secondary repositories) | [runtime/file-summary-manager.ts](runtime/file-summary-manager.ts) |
| The provider call that writes one summary (cheap model, pure-output tool policy) | [runtime/file-summary-generator.ts](runtime/file-summary-generator.ts) |

## Invariants

- Every surface applies the same deny-list to every path segment and refuses
  paths that resolve outside the repository.
- A search that did not look at everything says so and why
  (`truncationReasons`): an empty answer that was cut proves nothing. Across
  repositories, all are searched at once and each has its share of the answer.
- A regular expression (`regex=true`) is read by Git, in its own process: one that
  never ends stops with the time of its search and never holds the server. Where
  Git cannot read it, the text is looked for as it is written, and the answer does
  not say `regex`.
- `at=build` on `find`, `search`, `tree`, `file` and `discover` looks at the commit a build
  starts from ([build-base.ts](../../build-base.ts)) and not at the folder. It refuses
  what the folder's own reading refuses, says which commit it was, and tells the
  composition root what an agent was shown there.
- Summaries and story explanations share one budget, the app setting
  `summary_monthly_budget_usd`, and record their spend as `ai_invocations`
  (`file-summary`). Generations already started count against the budget
  before their cost is recorded.
- Summaries of a secondary repository live in the project's workspace, never in
  that repository's own Core folders.

## Reviewed public entry points

- [runtime/code-activity.ts](runtime/code-activity.ts)
- [runtime/code-explorer-router.ts](runtime/code-explorer-router.ts)
- [runtime/file-provenance.ts](runtime/file-provenance.ts)
- [runtime/file-story-manager.ts](runtime/file-story-manager.ts)
- [runtime/file-story.ts](runtime/file-story.ts)
- [runtime/file-summary-generator.ts](runtime/file-summary-generator.ts)
- [runtime/file-summary-manager.ts](runtime/file-summary-manager.ts)
- [runtime/project-code-discovery.ts](runtime/project-code-discovery.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability; the architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over
an eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/code` and any affected consumers.
