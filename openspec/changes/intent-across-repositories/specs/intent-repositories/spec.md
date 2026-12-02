## ADDED Requirements

### Requirement: One Intent across several repositories
An Intent SHALL work in every project repository its solution needs. Each repository SHALL get its own worktree, and all worktrees SHALL share one branch name. Repositories SHALL be chosen when the Intent starts (from the settled intent's `repositoryIds`, the spec's repositories or an explicit list), and the Intent's agent MAY add one later. Every repository SHALL be an available Git member of the project.

#### Scenario: Explore from a card with three repositories
- **WHEN** the person explores a settled intent that names three repositories of the project
- **THEN** the Intent runs in the primary's worktree, two more worktrees exist on the same branch, the spec targets all three, and the agent's turn lists every worktree

#### Scenario: Adding a repository on demand
- **WHEN** the agent finds that the solution also needs another repository of the project
- **THEN** it adds the repository, which gets a worktree on the Intent's branch and is listed from the next turn

### Requirement: Explicit launch order
The Intent SHALL record which repositories' pull requests must merge before others, as dependencies between its repositories, and SHALL reject an order with a cycle or an unknown repository. The order SHALL be shown as waves, for example `A → B & C`.

#### Scenario: A cycle is refused
- **WHEN** the agent records that A depends on B and B depends on A
- **THEN** the order is refused because no repository could ship first

### Requirement: One delivery group, one pull request per repository
Handing off a multi-repository Intent SHALL freeze every worktree and launch ONE delivery group of exactly its repositories. In that group, each repository's delivery SHALL adopt its own worktree and SHALL keep its own OpenSpec change. Each pull request SHALL list the sibling repositories with their pull requests and what it must merge after.

#### Scenario: Hand-off of three repositories
- **WHEN** the person hands off an Intent with three repositories
- **THEN** one group delivery has three repository deliveries, and each one adopted its own worktree on the shared branch

### Requirement: Merge order is enforced
A local merge or publish of a repository's delivery SHALL be refused while the repositories it depends on have not merged, naming what it waits for, unless the person explicitly forces it. Shipping the whole group SHALL process the repositories in dependency order.

#### Scenario: Merging the dependent first
- **WHEN** the person merges B's delivery while A, which B depends on, has not merged
- **THEN** the merge is refused and names A, and the person can still ship B by forcing it

#### Scenario: Shipping the whole group
- **WHEN** the person merges the whole group
- **THEN** A merges before B
