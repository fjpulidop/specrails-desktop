# Give runs the environment they need {#project-environment}

Some projects need credentials or local files to build and test, for example a token for a private package registry. Runs work in separate copies of your code, so tell Specrails what to pass on. Never commit secrets for this.

Everything on this page is in **Project settings**.

## Name the variables

In **Environment ▸ Worktree environment**, add the **names** of the variables your runs need and choose **Save environment**. Specrails saves only the names. When a run starts, it reads each value from your computer. An app opened from the Dock or Finder does not see your shell's variables, so Specrails also looks in your login shell. Keep the real value in your shell profile.

| Status | What to do |
| --- | --- |
| **Inherited** | Nothing: the app was started with it |
| **From login shell** | Nothing: Specrails read it from your login shell |
| **Not defined** | Add an `export` for it to your shell profile |
| **Shell timed out**, **Shell check failed** | Speed up or fix the profile, or start Specrails from a terminal |

After fixing your profile, choose **Check again**. A run with a missing name still starts, and its log says which one. Values are never shown. On Windows, Specrails uses only the environment it was started with.

## Copy .env files into runs

In **Environment ▸ Environment files in runs**, **Copy this project's .env files into runs** copies each repository's ignored `.env` files into every run. Agents in those runs can read them; they are never committed or shown in reviews. It is off by default.

## Choose what agents can see

**Environment ▸ Agent environment** decides which variables the project's agents receive:

- **Inherit (default)**: everything Specrails was started with, plus the names you added.
- **Minimal**: only the basics, the provider's sign-in and the names you added. Cloud or database credentials, for example, are held back.

A change applies to agents started afterwards. If a tool stops working in Minimal, add its variable's name.

## Let heavy work take turns {#work-slots}

When several agents build or run full test suites at once, the machine slows down for all of them. **Environment ▸ Work slots** lets that work take turns. It is off until you add a class; **Add the heavy preset** adds one slot shared by every project on this machine.

For each class, list the **commands** that always take it (by executable name) and, if you like, **command lines** (`*` matches any text). Agents, rails and loops of the project then run them as `sr-slot run <class> -- <command>`: it waits while every slot is held and shows its place in line. The **App resources** panel shows who holds each slot and who waits, and can free a slot that is stuck. Work slots need a Core that supports them; until then nothing changes.

## Gradle properties for Android

If you test an Android app on a device, **Environment ▸ Gradle properties for Test in Mobile Device** passes a properties file to the build:

- **Automatic (default)** uses `properties/<flavor>.properties` when the project has one.
- **A file** always uses the file you choose.
- **None** passes nothing.

## Choose the branch

**Branch ▸ Integration branch** is where rails start from and where their pull requests go. Leave it empty to use the repository's default branch. With several repositories, set each one's in **General ▸ Project workspaces and context folders**.

## Set the checks

**Verification commands** lists the commands that must pass after the agent finishes, such as your tests; what fails goes back to the agent. **Detect project checks** fills them in. With an empty list, the architect proposes checks on each run. See also [project rules](7-existing-projects.md).

## Guide the agent

- **Agent instructions**: how the agent should think and work in this project. They replace the global ones, written in **Settings ▸ AI providers ▸ Mission agent**.
- **General ▸ Rail pre-prompt**: extra instructions for Implement runs only.
- **Sub-agents**: whether missions may start helpers that work in parallel. Each one uses its own tokens.
- **Spend limits ▸ Review limit**: how many deliveries may wait for your review before new runs are refused.
