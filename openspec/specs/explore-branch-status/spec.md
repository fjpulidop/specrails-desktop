# explore-branch-status Specification

## Purpose
Lets users see, on the Explore panel, every repository taking part in a session and the branch status of each, so exploration across several repositories stays attributable.

## Requirements

### Requirement: Every participating repository is listed by name
The Explore panel SHALL list each repository in the session by name, starting with the session's own repository, which SHALL be shown even in a single-repository session. Membership SHALL NOT depend on branch availability.

#### Scenario: Single repository session
- **WHEN** the panel opens for a session with only its own repository
- **THEN** one row shows that repository's name and its branch

#### Scenario: Companion joins
- **WHEN** a companion repository is present on the session
- **THEN** a row for it is shown after the primary row, and a repeated companion id adds no duplicate row

#### Scenario: Name unknown
- **WHEN** the repository list has no name for a member id
- **THEN** the row shows the id as its name

### Requirement: Pending branch status
A participating repository without a confirmed branch SHALL show a localized "Pending" text instead of a branch, with no copy control, and SHALL never display another repository's branch.

#### Scenario: Companion without branch
- **WHEN** a companion has an empty branch
- **THEN** its row shows "Pending", has no copy button, and the primary row keeps its own branch

#### Scenario: Primary without worktree
- **WHEN** the session branch is null
- **THEN** the primary row is shown as pending

### Requirement: Branch confirmation updates the open panel
When a pending repository's branch is confirmed, its row SHALL show the branch name without the panel being reopened, and other rows SHALL keep their branches.

#### Scenario: Pending becomes confirmed
- **WHEN** the session is updated with a branch for the pending repository
- **THEN** that row shows the branch with a copy action and the other row is unchanged

### Requirement: Rows stay distinct when branch names match
The panel SHALL show each repository's name next to its branch even when several repositories share a branch name.

#### Scenario: Shared branch name
- **WHEN** two repositories both have branch `feat/x`
- **THEN** two rows are shown, each with its repository name and `feat/x`

### Requirement: Per-repository branch copy
Each confirmed branch SHALL have its own copy action that copies exactly the branch shown on its row and confirms with a toast. Its accessible name SHALL include the repository name and the branch.

#### Scenario: Copy a companion branch
- **WHEN** the user activates the copy action of the second row
- **THEN** the clipboard receives that row's branch and the accessible name reads "Copy branch name of <repository>: <branch>"

### Requirement: Localized branch strings
The pending label and the repository-specific copy label SHALL be available in all eight supported locales, and the locale catalogs SHALL stay in key parity, including the `prCard` and local-integration status strings that were missing.

#### Scenario: Interpolation
- **WHEN** the copy label is rendered in any locale
- **THEN** it interpolates the repository name
