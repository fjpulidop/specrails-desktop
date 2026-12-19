# One project, several repositories

Use one Spec when a change crosses repository boundaries, such as an API endpoint and the client that consumes it.

## Define the boundaries

Add the repositories to the same project in **Project settings ▸ General ▸ Project workspaces and context folders**, name them and choose each one's integration branch, for example `staging`. A Spec's branches start from it, and its pull requests go to it.

## Say where the change goes

In a project with several repositories, an Intent says which ones it changes, and the agent can add another when it needs one. Check them before you save the Spec. The same path in two repositories is not the same file.

## Build and deliver

When the Spec is built, each repository gets its own checkout, all on the same branch name. Verification runs each repository's own checks. Delivery opens one pull request per repository. See [checkouts and ports](../building/5-checkouts-and-ports.md).

Git cannot make separate repositories one atomic change. Merge the pull requests in the order they depend on each other, and don't assume one green repository means the whole change is in.

Detaching a repository from the project never deletes its local files.
