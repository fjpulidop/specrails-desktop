## ADDED Requirements

### Requirement: Public repositories of others are off by default
Agents SHALL NOT clone a public GitHub repository owned by anyone other than the person's GitHub account or one of their organizations unless the person turned on the Public GitHub repositories setting. The server SHALL enforce this for every clone an agent starts.

#### Scenario: Own organization
- **WHEN** the setting is off and an agent clones a repository owned by one of the person's organizations
- **THEN** the clone proceeds

#### Scenario: Private repository
- **WHEN** the setting is off and the repository is private or internal
- **THEN** the clone proceeds

#### Scenario: Someone else's public repository
- **WHEN** the setting is off and the repository is public and owned by someone else
- **THEN** the clone is refused with `public_repository_blocked`, and nothing is written to disk

#### Scenario: Unknown visibility
- **WHEN** the setting is off and neither ownership nor visibility can be determined
- **THEN** the clone is refused with `repository_access_unknown`, and the message says how to sign in to the GitHub CLI or add the repository by hand

#### Scenario: Setting on
- **WHEN** the setting is on
- **THEN** any valid GitHub repository may be cloned

#### Scenario: The person's own clone
- **WHEN** the person clones from the Add project dialog
- **THEN** the setting does not apply

### Requirement: Agents can search GitHub within the access rule
The mission agent SHALL be able to search GitHub repositories. While the setting is off, results SHALL be limited to repositories owned by the person's account or organizations.

#### Scenario: Scoped search
- **WHEN** the setting is off and the agent searches
- **THEN** only repositories of the person's account and organizations are returned

#### Scenario: No GitHub CLI
- **WHEN** the GitHub CLI is missing or signed out
- **THEN** the search answers that GitHub is unavailable and how to sign in

### Requirement: Agent clones go to the clone folder
Repositories an agent proposes to clone SHALL default to `<clone folder>/<repository name>`. The clone folder is an app setting (default `~/repos`), and the person can change the destination before approving.

#### Scenario: Default destination
- **WHEN** an agent proposes cloning `acme/payments-api`
- **THEN** the proposed destination is `<clone folder>/payments-api`

### Requirement: Each turn states the access
Every mission turn SHALL tell the agent whether public GitHub repositories are allowed.

#### Scenario: Turn note
- **WHEN** a mission turn starts
- **THEN** its context says `Public GitHub repos: off` or `on`
