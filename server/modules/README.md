# Server capability modules

Each capability owns its runtime coordination, stores and adjacent tests. The
[reviewed manifest](boundaries.json) records every production file, its imports
and its externally consumed subpaths. Explicit subpaths keep consumers from
initializing unrelated adapters through a catch-all barrel.

Modules: [accepted-commands](accepted-commands/README.md), [accounting](accounting/README.md), [agent-instructions](agent-instructions/README.md),
[agent-policy](agent-policy/README.md), [agent-runtime](agent-runtime/README.md),
[agent-sessions](agent-sessions/README.md), [agents](agents/README.md), [audit](audit/README.md),
[browser](browser/README.md), [cloud-profiles](cloud-profiles/README.md), [code](code/README.md),
[continuity](continuity/README.md),
[delivery](delivery/README.md), [diagnostics](diagnostics/README.md), [disclosure](disclosure/README.md),
[events-journal](events-journal/README.md), [execution](execution/README.md),
[execution-slots](execution-slots/README.md), [harness](harness/README.md), [inbox](inbox/README.md),
[missions](missions/README.md), [onboarding](onboarding/README.md), [power](power/README.md),
[project-rules](project-rules/README.md), [project-settings](project-settings/README.md),
[provider-quota](provider-quota/README.md), [repository-access](repository-access/README.md),
[schedule](schedule/README.md), [specs](specs/README.md),
[subscription-usage](subscription-usage/README.md), [tapflow](tapflow/README.md),
[terminals](terminals/README.md), [user-environment](user-environment/README.md),
[workspace-setup](workspace-setup/README.md).

Use pure domain/application cores where policy changes independently of effects
(for example project settings, spending caps in `execution/domain`, cost attribution
in `accounting/domain`, agent policy, provider quota, continuity, the merge of cloud profiles, the schedule). The
[architecture test](architecture.test.ts) has fixed core allowlists independent of
manifest generation: every domain/application/port file needs an explicit rule. It
also keeps missions free of delivery imports and the delivery modules acyclic.
Runtime code is explicitly effectful; placing it in a capability does not claim it
is infrastructure-free. Existing SQLite transactions and provider strategies retain
their ownership and failure contracts.

Server startup/project-route composition, common protocol types, database
migrations, platform/resource-location adapters and the providers/Jira/plugins/
mobile/MCP subsystems keep their established entry points outside this tree.
Those are shared infrastructure or already cohesive subsystems, not unassigned
feature code.

Validate with `node scripts/audit-server-modules.mjs --check` and
`npx vitest run server/modules/architecture.test.ts`. After reviewing an intended
boundary change, regenerate with `node scripts/audit-server-modules.mjs --write`
and update the owning module guide.
