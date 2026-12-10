# One project, several repositories

Use one shared spec when a feature crosses repository boundaries, such as an API endpoint and the client that consumes it.

## Define the boundaries

Add the repositories to the same project in **Project settings ▸ General ▸ Project workspaces and context folders**, name them and choose each integration branch, for example `staging`. New rails and missions branch from it, and **Integrate locally** merges into it. To publish the result too, edit a repository and turn on **Push after integrating locally**. In the spec, select the affected repositories under **Workspaces for this spec**. A spec with no selection uses the primary repository. A launch can add scope but cannot omit a repository required by its specs.

Git worktrees are prepared for the selected repositories before coordinated execution begins. Each file reference and delivery keeps its repository identity. Custom shell steps must target a repository explicitly in multi-repository runs.

## Accept the whole change

The delivery card has a section for each repository. Review and integrate them separately. The shared spec finishes only after every required delivery is accepted, including an explicit no-change result. A successful integration remains recorded if another repository fails; resolve and retry the outstanding part.

Git cannot make separate repositories one atomic transaction. Avoid assuming that one green repository means the whole feature is delivered.

Changing or detaching a member is blocked while specs or active work reference it. Detaching never deletes local files. See [delivery decisions](../missions/3-review-and-delivery.md).

## With Intent

An [Intent](../missions/6-intent-mode.md) can also work in several repositories, each in its own worktree on the same branch. Hand off delivers one pull request per repository. Each description has a “Part of a multi-repository change” block that lists the sibling repositories with their pull request links and “Merge after: …”. Merging or publishing a repository before the ones it depends on is refused with **Merge the pull requests it depends on first**; you can still force it after confirming, with **Ship it anyway**.
