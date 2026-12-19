# Projects with several repositories

A project can hold a frontend, a backend, libraries and other local repositories. They share one board, one Spec numbering, missions, the Jira connection and project settings. A Spec can name several repositories and the contract between them.

## Add repositories

When adding a project, pick its primary folder and use **Add folder** for more (the desktop folder picker accepts several at once). For an existing project, open **Project settings → General**, add repositories, name them and optionally set each one's integration branch. The primary folder keeps the project's identity and specs.

Folders must exist. Symbolic links are resolved; duplicate or nested roots in one project are refused. A repository can belong to several projects: each has its own specs, settings and history, and only the checkout on disk is shared. Removing one project leaves the others intact.

A folder without Git gives read-only context; it cannot be a place where a Spec is built.

## Which repositories a Spec builds in

A Spec names the repositories it changes. When it starts building, Specrails cuts one checkout per named repository, all on the same branch name, from each repository's integration branch. A Spec that names none is built in the primary repository. Naming a repository the project no longer has stops the start with an error.

The mission agent can read every repository of the project. Code and Git views have a repository picker, and file references keep their repository, so two `src/index.ts` stay distinct. Reading a repository does not add it to a Spec.

## Delivery

Delivery commits in each checkout and opens one draft pull request per repository; delivering again adds commits to the same pull requests. A repository with no remote gets a commit on the Spec's branch instead. Taking a delivery back closes all its pull requests. Git cannot make commits or merges atomic across repositories.

## Change or detach a repository

Names and integration branches can be edited without moving a checkout. Changing a secondary folder's path or detaching it is refused while specs or work still refer to it. Detaching never deletes files. A folder that disappears stays listed with an error; Specrails never redirects a Spec to the primary folder instead.

## MCP and API

- `specrails_projects` lists and changes projects and their repositories.
- Code and Git reads (`specrails_integrations`) take a repository; on a project with several, the agent must name it.
- To start a development server, the mission agent uses `specrails_system(background, op:"start", options:{command, confirmed:true, repositoryId})`. See [Mission applications and process logs](mission-processes.md).
- REST: `/api/projects/:projectId/repositories`, and code and Git routes under `/api/projects/:projectId/repositories/:repositoryId`. Unscoped routes use the primary repository.
