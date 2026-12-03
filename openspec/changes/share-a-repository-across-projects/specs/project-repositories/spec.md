## ADDED Requirements

### Requirement: A repository can belong to several projects
Specrails SHALL let a repository folder that another project already uses be registered as the repository of a new project. Each project SHALL keep its own workspace, specs, runs, profiles and settings; only the code checkout SHALL be shared. Project slugs SHALL stay unique.

#### Scenario: A second project on the same repository
- **WHEN** a project already uses a repository and the person creates another project with the same folder
- **THEN** the new project is registered, and its specs live in its own workspace, apart from the first project's specs

#### Scenario: Existing installations upgrade in place
- **WHEN** Desktop starts on a database where a repository path could belong to only one project
- **THEN** the database is upgraded so paths may repeat, and every project, repository and webhook is kept

### Requirement: Removing one project leaves the others intact
Removing a project that shares its repository SHALL delete only that project's own registry entry and workspace. When the removed project was the first on the repository, another project on it SHALL take its place without moving its workspace.

#### Scenario: Removing the first project
- **WHEN** two projects share a repository and the person removes the one created first
- **THEN** the other project keeps its specs, runs and workspace, and still resolves to them

### Requirement: Core installs a shared project into its own workspace
When Desktop runs Core's install for a project that shares its repository, Core SHALL install into that project's workspace, and SHALL preserve every shared project's registry entry when it rewrites the registry.

#### Scenario: Installing the second project
- **WHEN** Desktop installs the framework for the second project on a repository
- **THEN** Core writes it under the second project's workspace, not the first project's
