## 1. Storage

- [x] 1.1 Migration 43: `projects.path` not unique, rebuilt with foreign keys off and checked after
- [x] 1.2 Registry: `sharedProjects` entries per slug; mirror, reconcile, resolve, remove (heir promotion), restore

## 2. Resolution

- [x] 2.1 `resolveArtifacts(path, { projectSlug })`; every execution/tickets resolution passes the project slug
- [x] 2.2 Shared projects never use the in-repo store and never adopt pre-assembly specs
- [x] 2.3 Core `init` spawns carry `SPECRAILS_PROJECT_SLUG`

## 3. Core

- [x] 3.1 Resolve a shared entry by `SPECRAILS_PROJECT_SLUG`; keep `sharedProjects` on rewrite; count its providers

## 4. Agent

- [x] 4.1 Workspace-setup guide: a new project may reuse a repository another project has

## 5. Verification

- [x] 5.1 Unit tests (registry, migration, resolution; Core registry)
- [ ] 5.2 Dev app: a second project on an already registered repository, with its own backlog
