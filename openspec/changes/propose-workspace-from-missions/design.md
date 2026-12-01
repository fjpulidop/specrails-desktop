## Context

The parts of a workspace setup already exist:

- `POST /api/repositories/clone` clones with progress frames, given a caller `cloneId`.
- `POST /api/projects` creates a project with extra `repositories`.
- `POST /api/projects/:id/repositories` adds a membership.
- `PATCH /api/projects/:id/tickets/:id` takes `repositoryIds`.

Agent cards are fenced JSON blocks. Their decisions persist through `PATCH /api/agent/conversations/:id/messages/:messageId/intent`, one per `(kind, proposalIndex)`.

## Decisions

### The block

```workspace-plan
{ "version": 1,
  "reason": "Apple Pay touches the checkout UI and the payments API.",
  "project": { "mode": "create", "name": "Checkout" },
  "repositories": [
    { "url": "https://github.com/acme/checkout-web", "why": "Checkout UI (knowledge base: checkout service owner)" },
    { "url": "https://github.com/acme/payments-api", "why": "Payment provider integration" }
  ],
  "specId": null }
```

- `project` is either `{ "mode": "create", "name" }` or `{ "mode": "extend", "projectId" }`.
- Each repository has `url` (GitHub) or `path` (absolute folder), plus an optional `name` and `why`.
- There are 1–10 repositories, and the first one is the primary of a new project.
- `specId` is only valid with `extend`.
- Unknown keys are dropped. An invalid block renders as unreadable, never as a plan.

### Server module `workspace-setup`

- **`domain.ts` (pure):**
  - `parseWorkspacePlan` validates and normalises the block.
  - `planRepositoryName` names each repository.
  - `defaultDestination(cloneRoot, name)` gives the default clone path.
  - `resolveRepositoryAction(...)` returns one of `registered`, `existing_clone`, `clone`, `local_folder`, or `blocked` with a reason.
- **`application.ts`:**
  - `previewWorkspacePlan` resolves each repository without side effects.
  - `applyWorkspacePlan` clones the missing repositories in order, then registers or extends, then updates the spec. It returns the result per repository and the project id.
  - Both run over a port: GitHub access, registered repositories with their remotes, folder inspection, and the app API.
- **`adapters/http.ts`:** `POST /conversations/:id/messages/:messageId/workspace-plan/preview` and `…/apply`. The body holds the person's edited plan: `proposalIndex`, the selected repositories with their destinations, the project name, and per-repository `cloneId`s for progress. Dismiss uses the existing intent route.
- **`adapters/app-api.ts`:** the loopback client (`createInternalApi`), so clone, project and membership writes behave exactly like the dashboard's.
- **Composition:** `server/index.ts` mounts the router and passes it conversation lookup and decision recording from the agent store.

### Resolving a repository

1. **A registered repository (any project) whose origin matches the URL:** reuse its path; no clone. For `extend`, a repository the project already has is skipped as `already_member`.
2. **The destination exists and its origin matches:** reuse it, as an existing clone.
3. **The destination exists otherwise:** blocked with `destination_exists`. The person can edit the destination.
4. **The URL fails the access rule (`checkAgentClone`):** blocked with that reason.
5. **Otherwise:** clone.

A `path` repository must be an existing absolute folder; it is used as is.

### Apply is not atomic but is repeatable

Clones run first. If one fails, nothing is registered and the card shows the failure; a retry reuses the clones that worked (step 2 above). Registration and membership writes come last.

The decision is recorded only after success, with `config` holding `{ projectId, repositories: [{ name, path, repositoryId, action }], specId }`.

### Continuing the conversation

After a successful apply, the client pins the mission to the project (the existing pin path) and sends the person's reply: "Workspace ready: …", which names the project id and the repositories. The agent then goes on: it re-offers Explore, or writes the spec with the new `repositoryIds`.

### Prompt

- A short `WORKSPACE_PLAN_SYSTEM_CLAUSE` in the core says when to propose a plan, the discovery order, never to invent URLs, never to clone or register with other tools, and that the card is the confirmation.
- The block contract and examples live in the guide topic `workspace-setup`.
- The turn note from `control-agent-repository-access` gives the current access.

## Risks

- **Long clones keep the apply request open.** The existing clone route does the same, the card shows progress, and an abort removes only the partial clone.
- **Every plan field is model output, not trusted input.** The server re-validates everything: paths, URLs, project id, spec id. Nothing runs before the person approves.
