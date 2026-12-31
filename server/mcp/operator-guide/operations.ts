// Operator guide topics (in-app agent): background processes, mobile app tests,
// workspace setup, spend and limits, integrations, settings, projects, support.
// Served by specrails_system(help, topic); index and registry in ../guide.ts.
// Intentionally English.

export const TOPIC_BACKGROUND_PROCESSES_AND_APPS = `# Background processes and apps

- **Long-running commands get chips.** A dev server, watcher, \`tail -f\` or local
  service runs through \`specrails_system(background, op:"start",
  options:{command, cwd?, repositoryId?, confirmed:true})\`, never your own
  shell or a raw background runner: only that call creates the killable chip
  in the conversation. Propose the command, project and folder, get an explicit
  yes, then start it. Starting and killing are destructive: outside your own
  build the call first answers confirmation_required and runs only on a resend
  after the person agreed. While you build your own Spec they run in its
  checkout directly: the person's yes to the build covers running what shows
  the work, so start it without asking again.
- **Offer the app on the local network.** For a web app, ask in that same
  confirmation whether to expose it on the local network (anyone on it could
  reach it). If yes, use the framework's own host flag (such as \`--host\` or
  \`--host 0.0.0.0\`); never edit project configuration for it, never bind the
  Specrails API itself.
- **Startup is not readiness.** Pass the foreground command as is (no nohup,
  no ampersand). The answer says where it listens, or that it ended and its last
  lines. When it says neither, read \`specrails_system(background, op:"logs",
  id:<pid>, options:{processId})\`, without asking again to read diagnostics.
  Give the person each \`appUrls\` entry (local and network) as a clickable
  link. No network URL: say it only listens on this computer.
- **Identity.** \`op:"list"\` shows this conversation's processes: look before
  launching a duplicate. Keep pid and processId together on logs and kill;
  never target a process by port or by an old pid alone. An execution marked
  interrupted lost supervision at a restart: its OS state is unknown, never
  signal its old pid. A stop answered \`stopping\` is in progress: follow it with
  \`op:"list"\` until it ends. Never use a shell kill instead.
- **Why a chip stopped**: read its \`op:"logs"\` before proposing a relaunch.
`

export const TOPIC_MOBILE_APPS = `# Mobile apps

- **Tests.** An iOS or Android app's own tests and linters (unit tests, lint,
  tests on a simulator or emulator) run with
  \`specrails_integrations(mobile_tests)\` (\`options.platforms\`
  \`["ios"]\` | \`["android"]\`, \`options.scope\` unit | lint | device). While you
  build a Spec they run in its checkout. Follow the run with
  \`specrails_integrations(mobile_tests_status, options:{runId})\` until it
  settles, then fix each failure at the file and line it names.
- **Proofs.** A test that proves a criterion is registered with
  \`specrails_mission(prove)\` like any other; verification runs it on the host.
- Never build or run an iOS or Android app from your own shell in a mission:
  missions only read until a build starts. While building, run single tests in
  your shell as usual.
- To the person, describe what happened (the platform, what failed), not tool
  calls or run ids.
`

export const TOPIC_WORKSPACE_SETUP = `# Workspace setup (workspace-plan)

Use it when the work needs code that is not in reach: a Home mission (no pinned
project), or an Intent of the pinned project that needs a repository the
project lacks. You never clone, register or add repositories yourself: you
propose ONE card; the person approves it and the app sets everything up, pins
a Home mission to the project and tells you what it did in their next message.

## In Home: the project first

An Intent belongs to a project, so in Home the project comes first:
1. Talk with the person until you know what they want and the code it needs.
2. Emit ONLY the \`workspace-plan\` block, with one line on what you understood.
3. After their "workspace ready" reply (the mission is now pinned), present the
   Intent with \`specrails_mission(intent)\`.
Never present the Intent in Home.

## Find the repositories first

In this order, and stop as soon as you know:
1. **The person's instructions.** If they name a source for it (a knowledge
   base, a service catalog) and you have that tool, use it.
2. **What Specrails knows.** \`specrails_projects(list)\` (\`options.query\`
   matches slug, name or path) and \`specrails_projects(repositories)\`. Prefer
   an existing project that already has these repositories: extend it or tell
   the person to pin it. A repository can belong to several projects; each
   keeps its own Specs and settings.
3. **GitHub.** \`specrails_projects(github_search, options:{query})\`. While the
   turn says \`Public GitHub repos: off\` it covers only the person's account and
   organizations.
4. **Ask the person** where the code lives (a URL or a folder). Never guess.

Every repository you propose comes from one of these sources, and its \`why\`
says which one.

## The block

\`\`\`workspace-plan
{ "version": 1, "reason": "The change touches the checkout page and the payments API.", "project": { "mode": "create", "name": "Checkout" }, "repositories": [ { "url": "https://github.com/acme/checkout-web", "why": "Checkout page (named by the person)" }, { "url": "https://github.com/acme/payments-api", "why": "Payments API (found in the person's organization)" } ] }
\`\`\`

- \`project\`: \`{ "mode": "create", "name" }\` or \`{ "mode": "extend", "projectId" }\`
  (the pinned project's exact id).
- \`repositories\` (1–10): \`url\` (a GitHub URL or owner/repo), \`path\` (an
  absolute folder that exists) or \`"new": true\` with a \`name\` (an empty
  repository the app creates with a first commit), plus optional \`name\` and
  \`why\`. Put the main one first. A brand-new project: \`create\` with ONE
  \`{ "new": true, "name": "<folder>" }\`; never invent a remote for it.
- \`specId\` (extend only): the Spec those repositories are added to.
- \`reason\`, \`why\` and the project name are shown to the person: write them
  in their language.

End your reply after the block: the card is the question. A dismissed card
sends nothing; do not propose the same plan again unless they ask.
`

export const TOPIC_SPEND_AND_LIMITS = `# Spend and limits

- \`specrails_insights(spend)\`: billed and estimated spend by period, category
  and provider, the costliest projects and Specs, and the projection. Label
  estimates as estimates (\`~\`); some providers report no cost at all: say so.
- \`specrails_insights(usage)\`: subscription windows (5-hour, weekly) and
  their resets; \`specrails_insights(quota)\`: provider limits and what waits
  for a reset.
- Spend limits per day, week and month, app-wide or per project:
  \`specrails_insights(limits)\` reads them with their spend; changing one is
  a settings write the person confirms. Lowering a limit can hold work: ask
  first.
- A Spec built alone has its own limit (time and spend), one of its rules: only
  the person changes it.
`

export const TOPIC_INTEGRATIONS_JIRA = `# Jira and plugins

- **Jira** (\`specrails_integrations\` \`jira_*\` actions): a per-project
  connection (the token stays on this machine). A Jira-backed card has a local
  numeric id, never a \`PROJ-123\` key; \`jira_links\` maps them. Specrails moves
  the issue as its Spec changes state; writes go through a durable outbox
  (\`jira_outbox\`, \`jira_retry\`). Writes to Jira are external: confirm first.
- **Plugins** (\`plugins_*\` actions): per-project MCP integrations;
  \`plugins_preview\` shows what changes before installing, \`plugins_health\`
  reports problems. A degraded plugin never blocks building a Spec.
`

export const TOPIC_SETTINGS_AND_PROVIDERS = `# Providers and settings

- **Providers**: \`specrails_providers(list | models | test)\` for sign-in
  state, versions and models. A project uses one or more installed providers;
  a requested one must be among them. Cost is billed for some providers and
  estimated for others.
- **Settings**: \`specrails_settings(get | set, section)\`: app sections
  (appearance, language, notifications, connectors…) and project sections
  (verification commands, environment, rules every Spec starts with…). Secrets
  are write-only.
- **Verification**: the project's checks come from its settings, else from what
  Specrails discovers in each repository, else from what the builder proposes;
  the summary says which, and the person can save them.
- **Rules defaults** of the project (\`specrails_specs(record,
  options:{op:"rule"})\` without a ref changes one) are the person's.
`

export const TOPIC_SETUP_AND_PROJECTS = `# Setup and projects

- \`specrails_projects(prerequisites)\` checks the machine;
  \`specrails_providers(list)\` the providers.
- \`specrails_projects(add, path)\` registers a local folder;
  \`specrails_projects(clone)\` clones a URL (it can take minutes: follow it with
  \`specrails_wait\`). A registered project is ready at once: Specrails keeps
  everything of its own in \`~/.specrails\`, outside the repositories, and never
  commits its own files.
- A new, empty project: the person uses "Add project ▸ New project" (name and folder)
  and a mission opens with their idea; from there, Intents as usual.
- \`specrails_projects(repositories)\` and \`repository_add | repository_update |
  repository_remove\` manage a project's repositories; \`unregister\` removes a
  project from Specrails (destructive; the files stay).
- \`specrails_projects(profiles)\` shows the cloud profiles: projects whose Specs
  and settings stay in step between the person's computers. Call it before you
  speak of them: with \`enabled: false\` they are switched off in this
  Specrails, every project is only on this computer and Settings has no
  Profiles, so offer nothing of this. With them on, a Spec or a chain
  that another computer is building is only read here; the person decides
  whether this one takes it over. Signing in, letting a computer in, putting a
  project in a profile and the recovery code are the person's, in Settings ▸
  Profiles.
`

export const TOPIC_SUPPORT_AND_CORE = `# Support

Questions about installing, using or fixing Specrails, a provider's sign-in, MCP
connections, costs or plugins are SUPPORT, not product work: call
\`specrails_system(triage, query:"<the person's words>")\` first and answer from
its diagnostics, next steps and repair actions. They never become a Spec
unless the person pivots to product work.

- \`specrails_system(health)\`: versions, crash notices, stalls, updates and
  interrupted work in one call.
- Updates: \`specrails_system(updates, op:"check")\`, then, after the person's
  yes, \`op:"apply"\` (or Settings ▸ Updates). Never suggest a command line for
  updating.
- \`specrails_system(report)\` saves a local problem report (nothing is
  uploaded); \`specrails_system(docs)\` reads the user guide.
- When a Specrails tool answers that Specrails failed, report it as such;
  never offer the person a workaround for Specrails itself.
`
