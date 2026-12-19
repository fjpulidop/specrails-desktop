# projects

Adding a project: the Add project dialog ([AddProjectDialog](components/AddProjectDialog.tsx)), a
new empty repository ([NewProjectForm](components/NewProjectForm.tsx), `POST /api/repositories/create`),
cloning from GitHub ([CloneRepositoryDialog](components/CloneRepositoryDialog.tsx)), the tool
prerequisites panel, the repository picker of multi-repository projects
([RepositoryScopeSelector](components/RepositoryScopeSelector.tsx)) and the project error boundary.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/AddProjectDialog.tsx](components/AddProjectDialog.tsx)
- [components/CloneRepositoryDialog.tsx](components/CloneRepositoryDialog.tsx)
- [components/ProjectErrorBoundary.tsx](components/ProjectErrorBoundary.tsx)
- [components/RepositoryScopeSelector.tsx](components/RepositoryScopeSelector.tsx)
- [lib/project-repositories.ts](lib/project-repositories.ts)

## Feature dependencies

- [providers](../providers/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/projects`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

## Existing projects from GitHub

`CloneRepositoryDialog` is shared by Add Project (primary and additional roots)
and the repository section in Project Settings. It clones first through the desktop
`POST /api/repositories/clone` endpoint, then supplies the completed local path to
the existing registration flow. Each entry keeps its original project ownership.
HTTPS and SSH GitHub URLs use the computer's configured Git credentials. The user
chooses a new absolute destination under an existing parent; existing directories
are never reused. A failed clone removes its own partial directory. A successful
clone is retained if registration is cancelled or fails, so the local-path flow
can retry without another download. Cloning has a five-minute timeout and no
interactive credential prompts; it does not install dependencies or register a
project automatically. Tests cover destination protection, transport validation,
errors, duplicate submissions and passing the completed path back to the form.

## Setup prerequisites

`usePrerequisites({ enabled })` reads `GET /api/setup-prerequisites` only while the
surface that shows it is open (`AddProjectDialog` passes its `open` prop): each read
can make the server probe ~16 tools. The last status stays shown while a newer one
loads. On window focus it reads again only when the status reports something missing
(with `?refresh=1`, the person may have just installed it) or is over a minute old.
`recheck()` always asks the server to probe again (`?refresh=1`).
