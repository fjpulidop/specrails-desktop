# Choose a loop and follow its rail

A rail is the lane where specs get built. Its loop is the process it follows, and each launch is a run. A mission can launch rails for you; on the Board you launch them yourself.

## Launch a rail

1. Drag a spec onto a rail, or press `M` on a focused card and pick the rail.
2. Check the engine, the model and the loop. If the project has several repositories, check those too.
3. Press **Play**.

In a Git repository, each run works in its own isolated copy, so several rails can run at once without touching your folder. In a folder without Git, the run works directly on your files and there is no pull request.

Specs on the same rail are built together in one run. Put independent specs on separate rails. **Add rail** creates another one, and **Launch all** starts every ready rail after you confirm.

## What a rail runs {#rail-loops}

The loop to pick for a spec is **Implement**:

1. An architect plans the change.
2. A developer builds it.
3. Specrails runs your project's checks.
4. A reviewer compares the result with the spec.

If the checks or the reviewer find a problem, a fixer corrects it and they look again. When everything passes, the work becomes a [delivery](../missions/3-review-and-delivery.md) for you to decide on.

The picker also lists your own loops, including those you add from the [templates gallery](5-the-loop-builder.md). If the spec has a [triage](../specs/1-specs-and-the-backlog.md#triage) and you have not chosen a loop, the rail starts with the recommended one.

Three other loops come with the app but are not picked on a rail:

- **Fix PR CI** repairs a pull request. It starts from **Fix CI / conflicts** on a delivery, from a mission's offer, or from **Run on a PR…** in **Loops**.
- **Test in Mobile Device** opens your app on a device. It needs the Tapflow plugin, and starts after a delivery or from **Loops**.
- The [Intent hand-off](../missions/6-intent-mode.md#intent-hand-off) starts when you press **Hand off**.

## Time and cost forecast {#launch-forecast}

Before you launch, the rail shows how long runs like this usually take and what they usually cost, for example *Usually 6–9 min · $2–4 for runs like this*. It comes from your own finished runs in this project with the same engine. Until there are at least five, it says **Not enough history yet**. The cost appears only when the engine bills for use. It is an estimate, not a bill.

**May pause at the limit** means this run could reach one of your [spend limits](../insights/1-analytics-and-cost-tracking.md#daily-budget). Once a limit is used up, launches are refused until you raise it or it resets.

## Why a run waits before starting

- **No free slot.** The app runs only as many rails at once as your computer, the project and the AI provider allow. The run says what it waits for (a free run slot, the CPU, memory or the provider's quota) and starts by itself.
- **Review limit.** In **Project settings ▸ Spend limits** you can set a **Review limit**: how many deliveries may wait for you at once. When it is reached, decide on one before launching something new.
- **A failed check.** **Launch all** checks the free disk space and whether your engines and GitHub are signed in. Fix a failed check, then **Check again**.

## Usage limits {#usage-limits}

Subscription plans limit how much you can use in a period. When a run reaches that limit it pauses instead of failing, and resumes by itself when the limit resets. You can also choose:

- **Resume now**.
- **Don't resume on its own**, to leave it paused.
- **Continue now with** another provider, when the run allows it. The work done so far is kept.

In a mission, choose whether to continue when the limit resets or now with another provider.

## Pause or stop

On a running rail, **Pause** waits for the current step to finish, and **Resume** continues the same run. **Stop** ends it; you can still [continue it](2-the-job-detail-view.md) later. Runs that cannot pause show only **Stop**.

## Work on an integration branch {#integration-branch}

The integration branch is where your work comes together, for example `staging`. New work branches from it and **Integrate locally** merges into it. Set it in **Project settings ▸ Branch**. Left empty, it is the repository's default branch.

Each repository can have its own: **Project settings ▸ General**, then **Edit** on the repository. There you can also turn on **Push after integrating locally**, which also pushes the branch to `origin` after each local integration. It never forces: if the push is rejected, the delivery says so and your work stays on this computer.
