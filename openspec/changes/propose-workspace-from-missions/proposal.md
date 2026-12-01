## Why

A mission without a project can understand an idea, but cannot get the code it needs. The person has to leave the conversation, clone the repositories, add the project, and come back to pin it. The same happens in a project whose spec turns out to need another repository. Specrails already has every piece of that setup: GitHub clone, multi-repository projects, repository membership. Only the agent cannot propose it.

## What Changes

- **A workspace plan card.** The mission agent can propose the code a piece of work needs with one fenced `workspace-plan` block, which renders as a card. The plan either creates a project or adds repositories to an existing one. Each repository is a GitHub URL or a folder on disk, with a reason. Optionally it names the spec those repositories should be added to.
- **The person decides before anything happens.** For each repository the card shows what will happen:
  - use the copy Specrails already has;
  - use a clone already on disk;
  - clone it to `<clone folder>/<name>`, with the destination editable;
  - blocked, with the reason.

  The person can untick repositories, rename the new project, and then Approve or Dismiss.
- **On approval the server carries out the plan.** It clones what is missing, with progress shown on the card, and never overwrites a folder. Every clone passes the repository access rule from `control-agent-repository-access`. Then it creates the project, or adds the memberships to the existing project. It adds the repositories to the named spec. Finally it records the decision on the message, so the card stays decided after a reload.
- **A brand-new repository.** A plan repository can be `"new": true` with a name. The app creates an empty Git repository in the clone folder (main branch, a README and a first commit), so a completely new project can start from the conversation.
- **Add project ▸ Talk it through in a mission.** A third option in the Add project chooser opens a Home mission. The agent's first message asks for the goal, offers to find the repositories that fit, and offers to create a brand-new project.
- **Everything through MCP.** Everything above works from Claude CLI or Codex CLI through the Specrails MCP, without the app:
  - workspace plans appear among a mission's cards and offers;
  - `card_decide` approves them, with the person's choices and a confirmation that previews each repository's action, or dismisses them;
  - `specrails_projects` gains `create_repository`;
  - `specrails_missions(create)` takes `options.opening: "workspace"`.
- **The mission continues on its own.** A Home mission is pinned to the new or extended project. The card then tells the agent what was set up, so the conversation goes on: for example, Explore on the settled intent now has a project.
- **The operator core says when to propose a plan:**
  - after a settled intent in Home when the work needs code;
  - when a spec or intent in a pinned project needs a repository the project lacks.

  It also says where to look, in order:
  1. the tools the person's instructions name;
  2. what Specrails already knows;
  3. `github_search`;
  4. ask the person.

  It must never invent URLs, and never clone or register through other tools. A guide topic, `workspace-setup`, holds the detail.

Not in this change: an Intent session spanning several repositories at once (it still works in one repository of the project), and hosts other than GitHub.

## Capabilities

### New Capabilities

- `mission-workspace-plan`: the agent proposes, and the person approves, the project and repositories a piece of work needs.

### Modified Capabilities

None. A started mission is still never re-pinned by a sidebar change; approving a plan is an explicit pin.

## Impact

- Server:
  - a new `server/modules/workspace-setup/` module (pure plan parsing and decisions; preview and apply over the app's own API) mounted at `/api/agent`;
  - `agent-store.ts` (decision kind `workspace-plan`);
  - the operator core clause and the `workspace-setup` guide topic;
  - fence promotion;
  - the boundaries manifest.
- Client:
  - the card in missions, its API and parser, and fence promotion;
  - the Add project chooser option and the mission opening (`opening` on `POST /api/agent/conversations`);
  - 8 locales.
- Tests, missions and module READMEs, the source map. No migration (decisions live in the existing JSON column).
