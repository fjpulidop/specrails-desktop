# Checkouts and ports

A Spec is built in a checkout of its own: a Git worktree for each repository it changes, all on the same branch, kept outside your project folder. Your own folder and branch stay untouched, so several Specs can be built at once.

## Branches

Each checkout starts from the repository's integration branch (**Project settings ▸ Branch**, or each repository's in **General**). Building the Spec again, or relaunching it, goes on in the same checkouts. A [chain](4-chains.md) uses one checkout and one branch for all its Specs.

In a repository where nobody has committed anything there is nothing to start from. The card says so before you press, with a button that makes the first commit. If its folder already has files, that commit leaves them out: commit them yourself if the agent needs them.

Specrails leaves none of its own files in the checkout, and only Specrails commits and pushes from it.

## Ports {#ports}

Two Specs built at once would both reach for the same port when they start a server or run end-to-end tests. So each Spec's checkout gets its own small block of ports: every process started there receives `PORT` (unless it sets its own) and `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START` and `SPECRAILS_RUN_PORT_RANGE_END`. Make your dev server and test config read `PORT` and they will not collide. The [background processes](../insights/4-background-processes.md) view shows what each one serves.

## When a Spec is over

When a Spec is closed or discarded, the processes its build left running are stopped. A day later its checkouts are taken off the disk. Nothing is lost:

- What nobody committed is first set aside on a branch of its own.
- The Spec's branch stays.
- Restoring the Spec and building it again mounts the checkouts back where its work was.

A checkout that another Spec still needs, such as the one of a chain that is not over, is kept.
