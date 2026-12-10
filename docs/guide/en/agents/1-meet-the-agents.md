# Understand the agent roles {#agents}

When a rail runs Implement, the work is split between specialized agents. Each has one job, so you can see where a change was planned, built and checked.

## Who does what

| Role | What it does |
| --- | --- |
| **Architect** (`sr-architect`) | Reads the spec and your code, and plans the change |
| **Developer** (`sr-developer`) | Writes the code and the tests |
| **Reviewer** (`sr-reviewer`) | Checks the result against the spec and can send it back |

The agent you talk to in a mission is a different one. It explores, creates specs and launches runs; these three work inside a run.

Every role receives the spec's [intent](../missions/6-intent-mode.md) first: why the change is wanted and what it must achieve.

## Open the Agents page

The Agents page belongs to a project and has no button of its own:

1. Switch to **Board** and choose the project.
2. Press **Cmd+4** (**Ctrl+4** on Windows and Linux).

It has three tabs:

- **Profiles**: save which models the roles use. See [profiles](2-profiles-and-the-balanced-default.md).
- **Usage**: how the jobs of each profile went.
- **Catalog**: read the three roles and add [custom agents](4-custom-agents-catalog.md).

You don't need this page to work with Specrails. The roles are included in the app and need no setup.

## Check the result, not the label

A role's name does not prove its work was good. Open the [job](../pipeline/2-the-job-detail-view.md) to see each step, the checks that ran and what the reviewer found.
