## ADDED Requirements

### Requirement: The agent proposes a workspace as a card
The mission agent SHALL propose the project and repositories a piece of work needs as one fenced `workspace-plan` block. The app SHALL render it as a card showing, per repository, what approving would do. Nothing SHALL be cloned or registered before the person approves.

#### Scenario: Plan in Home
- **WHEN** a Home mission settles an intent that needs code, and the agent emits a plan to create a project with two GitHub repositories
- **THEN** the card shows the project name and, per repository, whether it will be cloned (and where), reused, or blocked

#### Scenario: Invalid plan
- **WHEN** the block is not valid JSON or breaks the contract
- **THEN** the card says it cannot be read, and no action is offered

### Requirement: Approving sets the workspace up
On approval the server SHALL clone the selected repositories that are missing, reusing those Specrails or the disk already have, and never overwriting a folder. It SHALL then create the project or add the repositories to the existing one, and add them to the named spec. The decision SHALL persist on the message.

#### Scenario: Create
- **WHEN** the person approves a create plan
- **THEN** the repositories are cloned, the project is created with the first one as primary, the mission is pinned to it, and the agent is told what was set up

#### Scenario: Extend for a spec
- **WHEN** the person approves an extend plan that names a spec of the pinned project
- **THEN** the missing repository becomes a member of that project and is added to the spec's repositories

#### Scenario: Already there
- **WHEN** a repository in the plan is already registered, or already cloned at its destination
- **THEN** it is reused without cloning

#### Scenario: Clone fails
- **WHEN** one clone fails
- **THEN** nothing is registered, the card shows which one failed and why, and a retry reuses the clones that succeeded

#### Scenario: Dismissed
- **WHEN** the person dismisses the card
- **THEN** nothing changes and the card stays dismissed after a reload

#### Scenario: Blocked repository
- **WHEN** a repository fails the access rule
- **THEN** the card shows it as blocked with the reason, and approving never clones it

### Requirement: The agent looks for repositories before proposing
The operator core SHALL tell the agent to find repositories in this order: the tools the person's instructions name, what Specrails already knows, the scoped GitHub search, and finally asking the person. It SHALL tell the agent never to invent repository URLs and never to clone or register through any other tool.

#### Scenario: No knowledge base
- **WHEN** no tool from the person's instructions is available and no repository fits
- **THEN** the agent asks the person where the code is instead of guessing

### Requirement: A brand-new repository
A plan repository marked `new` SHALL be created by the app as an empty Git repository: a main branch, a README and a first commit, in a folder that did not exist. It SHALL never be created over an existing folder or inside a system directory.

#### Scenario: New project from nothing
- **WHEN** the person approves a create plan with one new repository
- **THEN** the repository is created in the clone folder, and the project is registered around it

#### Scenario: Folder taken
- **WHEN** the destination of a new repository already exists
- **THEN** the card shows it as blocked, and nothing is created

### Requirement: Talk it through in a mission
The Add project chooser SHALL offer to talk the project through in a mission. Choosing it SHALL open a mission with no project whose first agent message asks for the goal and offers to find the fitting repositories, or to create a brand-new project.

#### Scenario: Start
- **WHEN** the person chooses Talk it through in a mission
- **THEN** a Home mission opens with the agent's invitation, and no agent turn is spent until the person replies

### Requirement: Everything through the Specrails MCP
Every part of this capability SHALL be usable from an MCP client (Claude CLI, Codex CLI) without the app:

- a mission's workspace plan SHALL appear among its cards and offers;
- `card_decide` SHALL approve it (with the person's choices and a confirmation that previews what each repository will do) or dismiss it;
- `specrails_projects` SHALL search GitHub, clone, and create a new repository;
- a mission SHALL be creatable with the workspace invitation.

#### Scenario: Approve from an MCP client
- **WHEN** an MCP client calls `card_decide` with `approve` on a pending workspace plan and confirms the preview
- **THEN** the workspace is set up, the mission is pinned to the project, and the agent's next reply comes back in the same call

#### Scenario: Blocked choice
- **WHEN** the selected repositories include a blocked one
- **THEN** `card_decide` answers a conflict naming it, and nothing is set up

#### Scenario: New repository from an MCP client
- **WHEN** an MCP client calls `specrails_projects(create_repository)` with a name
- **THEN** an empty repository is created in the clone folder and registered as a project

### Requirement: In Home, the workspace comes with the settled intent
In a mission with no project, the operator SHALL emit the workspace plan in the same turn as the settled intent, because both Explore and Delegate need a project. When Explore is chosen without a project, the app and MCP SHALL offer to ask the agent for the workspace instead of a dead end.

#### Scenario: Settled intent in Home
- **WHEN** the person settles an intent in a Home mission and wants a new project
- **THEN** the same agent turn carries the settled intent card and the workspace plan

#### Scenario: Explore without a project
- **WHEN** the person opens Explore on a settled card in a mission with no project
- **THEN** the confirmation explains that a project is needed and offers to ask the agent to set it up; choosing it sends that request as the person's reply

#### Scenario: Explore without a project over MCP
- **WHEN** an MCP client decides explore on a card of a mission with no project
- **THEN** the error names the next call: a message asking the mission to propose its workspace
