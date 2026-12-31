# Give agents the environment they need {#project-environment}

Some projects need credentials or local files to build and test, for example a token for a private package registry. A Spec is built in a separate checkout of your code, so tell Specrails what to pass on. Never commit secrets for this.

Everything on this page is in **Project settings**.

## Name the variables

In **Environment ▸ Environment variables in Spec checkouts**, add the **names** of the variables the agents need and choose **Save environment**. Specrails saves only the names. When an agent starts, it reads each value from your computer. An app opened from the Dock or Finder does not see your shell's variables, so Specrails also looks in your login shell. Keep the real value in your shell profile.

| Status | What to do |
| --- | --- |
| **Inherited** | Nothing: the app was started with it |
| **From login shell** | Nothing: Specrails read it from your login shell |
| **Not defined** | Add an `export` for it to your shell profile |
| **Shell timed out**, **Shell check failed** | Speed up or fix the profile, or start Specrails from a terminal |

After fixing your profile, choose **Check again**. Values are never shown. On Windows, Specrails uses only the environment it was started with.

## Copy .env files into checkouts

In **Environment ▸ Environment files in Spec checkouts**, **Copy this project’s .env files into Spec checkouts** copies each repository's ignored `.env` files into every Spec's checkout. Agents there can read them; they are never committed or shown in a review. It is off by default.

## Choose what agents can see

**Environment ▸ Agent environment** decides which variables the project's agents receive:

- **Inherit (default)**: everything Specrails was started with, plus the names you added.
- **Minimal**: only the basics, the provider's sign-in and the names you added. Cloud or database credentials, for example, are held back.

A change applies to agents started afterwards. If a tool stops working in Minimal, add its variable's name.

## Let heavy work take turns {#work-slots}

When several agents build or run full test suites at once, the machine slows down for all of them. **Environment ▸ Work slots** lets that work take turns. It is off until you add a class; **Add the heavy preset** adds one slot shared by every project on this machine.

For each class, list the **commands** that always take it (by executable name) and, if you like, **command lines** (`*` matches any text). Agents of the project then run them as `sr-slot run <class> -- <command>`: it waits while every slot is held and shows its place in line. The **App resources** panel shows who holds each slot and who waits, and can free a slot that is stuck.

## Choose the branch

**Branch ▸ Integration branch** is where a Spec's branch starts and where its pull request goes. Leave it empty to use the repository's default branch. With several repositories, set each one's in **General ▸ Repositories and folders**.

## Guide the agent

- **Agent instructions**: how the agent should think and work in this project. They replace the app-wide ones, written in **Settings ▸ AI providers ▸ Mission agent**. The project's own `CLAUDE.md` or `AGENTS.md` is respected too.
- **Verification commands**: the checks that verify a Spec. See [your project's checks and rules](7-existing-projects.md).
- **Sub-agents**: whether agents may start helpers that work in parallel. Each one uses its own tokens.
- **Spend limits**: the project's daily, weekly and monthly limits. See [spending limits](../insights/1-spend-and-limits.md#daily-budget).
- **Rules ▸ Rules of a rail**: the rules every new Spec of the project starts with. See [rules and limits](../building/2-rules-and-limits.md).
