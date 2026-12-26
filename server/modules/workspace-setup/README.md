# Workspace setup (workspace plans)

The mission agent proposes the project and repositories some work needs as a
fenced `workspace-plan` block. The person approves it on a card, and the
server sets everything up:

- it clones what is missing;
- it creates new empty repositories;
- it reuses checkouts Specrails or the disk already have;
- it creates a project, or adds memberships to an existing one;
- it adds the repositories to a spec's scope.

## Flow

1. **Preview**: `POST /api/agent/conversations/:id/messages/:messageId/workspace-plan/preview`.
   - The plan is read back from the stored agent message and never trusted from the body.
   - The body holds only the person's choices: `include`, `destinations` and `projectName`.
   - The answer gives one action per repository:
     - `already_member`
     - `registered`
     - `existing_clone`
     - `clone`
     - `new_repository`
     - `local_folder`
     - `blocked`, with a reason
2. **Apply**: `…/workspace-plan/apply`.
   - It runs the clones and new repositories first.
   - If one fails, nothing is registered, and a retry reuses the clones that finished.
   - Then it registers the project or the memberships, then updates the spec scope.
   - The decision (`workspace-plan`, `accepted`) is recorded only after success.
   - Dismissing uses the ordinary card-intent route.
3. **Afterwards** the server pins the mission to the project and tells the agent what was set up, in an automatic turn: nothing is written in the person's name.

Every clone passes [repository-access](../repository-access/README.md).
Writes go through the app's own routes over the loopback API:

- `/repositories/clone`
- `/projects`
- `/projects/:id/repositories`
- the ticket `PATCH`

So they behave exactly like the dashboard's.

## Where to change behavior

| Change | Owner |
| --- | --- |
| Block contract, names, destinations, repository action rules, selection | [domain.ts](domain.ts) (pure) |
| Preview and apply, ordering and failure semantics | [application.ts](application.ts) |
| What a setup reads and writes | [ports.ts](ports.ts) |
| Loopback API, folder facts (`git config` origin), new repositories (`git init`, README, first commit) | [adapters/app.ts](adapters/app.ts) |
| HTTP routes | [adapters/http.ts](adapters/http.ts), mounted at `/api/agent` by `server/index.ts` |
| Public imports | [index.ts](index.ts) |

The agent learns the protocol from the mission's operator prompt
([agent-operator-prompt.ts](../missions/runtime/agent-operator-prompt.ts)) and
the `workspace-setup` guide topic ([server/mcp/guide.ts](../../mcp/guide.ts)).
Over MCP v2 the card is decided with `specrails_missions(action: "card_decide")`,
which calls the same preview and apply routes.

The card is `client/src/features/missions/components/AgentWorkspacePlanCard.tsx`.

Add project ▸ "Talk it through in a mission" opens a Home mission with the
agent's invitation (`opening: { kind: 'workspace' }` on `POST /api/agent/conversations`).

Tests: `npx vitest run server/modules/workspace-setup`.
