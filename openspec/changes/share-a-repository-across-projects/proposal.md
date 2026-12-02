## Why

A repository could belong to only one Specrails project: `projects.path` was UNIQUE, and the shared artifact registry (`~/.specrails/registry.json`) gave each repository path ONE workspace, backlog, profiles and state. People want separate projects over the same code, for example one project per initiative or experiment, each with its own backlog, runs and settings. Today the second project is refused with "already registered". Even if it were allowed, both projects would share one backlog, and removing either would delete the other's workspace.

## What Changes

- **Database:** `projects.path` is no longer unique (migration 43 rebuilds the table with foreign keys off, so no repository or webhook row cascades). Slugs stay unique.
- **Registry:** the first project on a repository keeps the existing per-path entry (the "owner"; unchanged contract for Core). Each further project gets its own entry in `sharedProjects`, keyed by its slug, with its own workspace under its slug.
  - Resolution is per project: `resolveArtifacts(path, { projectSlug })`, which every `resolveProjectExecution` / `resolveProjectTicketsPath` caller now passes.
  - A shared project never falls back to the repository's in-repo store. It also never adopts the repository's pre-assembly specs, because those belong to the owner.
  - Removing a shared project drops only its own entry and workspace. Removing the owner promotes a shared project to owner without moving its workspace.
  - The startup reconcile keeps ownership stable.
- **Core:** `init` honours `SPECRAILS_PROJECT_SLUG`, which Desktop sets on every Core `init` it spawns, so a shared project installs into its own workspace. Core keeps `sharedProjects` when it rewrites the registry, and counts shared projects' providers for framework materialization (Core change).
- **Missions:** the workspace-setup guide lets the agent create a project with a repository another project already has, when the person wants a separate backlog.

## Impact

- `server/desktop-db.ts`, `server/artifact-registry.ts`, `server/workspace-resolution.ts`, `server/project-registry.ts`, `server/setup-manager.ts`, `server/offline-assemble.ts`, `server/pre-assembly-specs.ts`, `server/desktop-router-projects.ts`, and the path-only callers (Jira sync, ticket watcher, contract refine, agent refine, chat manager, context budget)
- `server/mcp/guide.ts` (workspace-setup topic)
- specrails-core: `src/installer/util/registry.ts`, `src/installer/phases/framework-lifecycle.ts`
- Ticket branch names stay collision-free through the existing repo-level collision check (`-2` suffixes) and are not project-prefixed.
