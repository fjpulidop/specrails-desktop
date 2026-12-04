# Rails & jobs

You've got specs on the board. This is where they turn into code. A **rail** is the lane that drives a spec through the full pipeline — Architect → Developer → Reviewer → Ship — running real AI agents for your project. This page covers launching a rail, parallel execution, and watching the work happen live.

## What a rail is

Think of your screen split in two:

```
SpecsBoard (left)            Rails (right)
─────────────────            ─────────────────
#1 Login flow      ─┐
#2 Webhook retry    │  drag onto
#3 Cost limits      │ ────────────►   Rail 1   ▶ Play
#4 Audit log        │
                    └────────────►   Rail 2   ▶ Play
```

A rail is an **execution lane**. You drag a spec card from the SpecsBoard onto a rail, then press **▶ Play**. For git repositories, the rail launches the pipeline in an isolated git worktree so the AI can edit files and run tests without touching your active working tree. If the project is not a git repo yet, Specrails clearly degrades to shared-folder execution and tells you that no branch or PR card will appear.

You can have several rails to organise work into named lanes (one for the feature you're focused on, another queued behind it). Rails are **dynamic**: the **+ Add** button in the Rails header creates a new lane (up to 12 per project) and idle empty lanes can be deleted. Every rail is server-backed, so your set of lanes survives reloads and is visible to the mobile companion and the in-app agent — the agent can even create a rail itself when all lanes are busy.

## Launching a rail on a spec

1. **Drag a spec card** from the SpecsBoard onto a rail. The spec's ID shows up in the rail's spec list. (Prefer not to drag? Use the **Move to rail** popover on the spec card — it shows a status dot per rail so you don't drop work onto a busy lane.)
2. **Pick a Loop** in the rail header. A rail runs a **Loop** — that's the work it performs. The default is the built-in `Implement` loop; you can also pick a custom loop — one you built yourself or added from the loop gallery (for example `Freestyle` or `SDD Quick (OpenSpec)`). See [The Loop Builder](the-loop-builder).
3. **Press ▶ Play.**

That's it. The rail spins up an AI CLI process in the right execution context and starts the pipeline.

### What's in a rail header

| Control | What it does |
|---------|--------------|
| **Status pill** | `idle`, `running`, or `failed`. There's no separate "completed" — a rail returns to `idle` when its job finishes cleanly. |
| **Spec list** | The IDs assigned to this rail. Drag more in, drag them out to detach. |
| **Loop picker** | The Loop this rail runs — the built-in `Implement` or a custom loop. See the table below. Persisted per rail. |
| **Profile picker** | Which provider-scoped agent profile runs (Claude rails). Only appears once the effective provider has at least one profile. |
| **▶ Play / ■ Stop** | Start or cancel. |

### What a rail runs: Loops {#rail-loops}

A rail runs a **Loop** — the recipe for the work. One loop is **built in** and covers the common case; every other loop is a custom loop you add from the gallery or build yourself:

| Built-in loop | Command | What it does |
|------|---------|--------------|
| **Implement** | `/specrails:implement` | One job covering all specs on the rail. Runs the full Architect → Developer → Reviewer → Ship pipeline. The everyday default. |

**Freestyle** and **SDD Quick (OpenSpec)** are no longer built in. They are ordinary templates in the loop gallery: add one from **Loops → Templates**, publish your copy and pick it on a rail like any custom loop. The app never offers them on its own, and a rail that was set to either of them reverts to `Implement`. Freestyle needs a provider with Freestyle support (Claude, Codex, Gemini, Kimi or a local engine).

To run several specs, put related ones (up to 3) on one rail — `Implement` runs them as one aggregate job — or spread independent specs across several rails: each git-backed rail runs in parallel in its own isolated worktree.

The built-ins are editable, too: edit one in the Loop Builder and publish it, and every rail that picks it runs your version (use **Restore original** to go back).

## The job queue

Every time you press Play, the rail run becomes a **job**. The most important rule to internalise:

> **Rails run in parallel.** Every git-backed launch isolates its work in a per-spec git worktree, so several rails can run at the same time inside the same project without stepping on each other. Fresh work settles into an **On review** decision card where you can create a draft PR or discard it; follow-up work for a spec that already has an open PR continues that PR branch instead of starting over from the integration branch.

Want everything moving at once? The **Launch all** button in the Rails header starts every ready lane in one go, after a single confirmation that frames the total cost (N rails × AI spend). Rails that are empty, already running, or awaiting a PR decision are skipped and reported in a compact summary toast. The in-app agent has the same power through `specrails_rails(launch_all)` — and it will create a fresh rail when no free lane exists.

While the **Launch all** dialog is open, Specrails already prepares up to three worktrees in the background, so the rails start sooner once you confirm; a launch with nothing prepared fills its worktree while it fetches. Your Git `post-checkout` hook still runs once for each new worktree. Closing the dialog without launching drops what was prepared.

Projects without git do not get worktree isolation or PR continuation. They still run, but the rail writes directly into the shared project folder and the result is accepted or reverted manually from the spec board.

There's no global concurrency knob to tune. The only automatic throttle is budget-based: if you've set a daily budget (project or app-wide), the queue auto-pauses once that day's spend hits the cap.

## Watching it run

Find every job under **Jobs** in the project's right sidebar — a card list, newest first. Each card shows a status badge, the profile badge, a priority badge, duration, cost, and the launched command. Above the list:

- **Status filter chips** — show only jobs in a given status.
- **Date-range filter** — narrow to a time window.
- **Compare** — pick two jobs and view them side by side.

Click any card to open the **Job Detail view**, where the live streaming log and the live metrics live — and where, on Claude jobs, a chat composer lets you **ask the running agent questions or steer it mid-run** without stopping anything. That's the next page: [The Job Detail view](the-job-detail-view).

## Cancelling a job

Click **■ Stop** on the rail header. The app sends `SIGTERM` to the subprocess, waits **5 seconds** for a clean exit, then `SIGKILL`s it. Nothing is left half-spawned.

## Stopping everything

If something looks wrong:

- **One rail** — click **■ Stop** on its header.
- **Auto-pause on budget** — set a daily budget and the queue pauses itself when that day's spend hits the cap.
- **Everything** — quit the desktop app, or run `specrails-desktop stop`.

## Integrate locally with uncommitted changes

**Integrate locally** merges an approved delivery into your integration branch (for example `main`) on this computer, without a PR. You do not need a clean checkout first:

- Uncommitted changes that do not touch the delivered files simply stay where they are.
- If your changes touch the same files, Specrails saves them as a git stash named `specrails: before integrating #N (…)`, integrates, and puts them back. The toast reads *Saved your local changes, integrated #N, and restored them.*
- If putting them back conflicts with the integrated code, Specrails leaves the branch exactly as integrated and **keeps the stash** — nothing is lost. The card shows *Your local changes are saved as a stash* with the conflicting files, **Restore my changes** (try again, for example after you changed the code) and the stash name to copy. Specrails then restores them itself on a new branch `specrails/restore-local-<id>` in a separate worktree: if they apply cleanly there it commits them; otherwise an AI conflict resolver works only inside that worktree, keeping both your intent and the integrated code, and Specrails commits the result. The card lists the restored files; **Bring them back to <branch>** moves them onto your branch (only then is the stash dropped) and **Discard the restored branch** removes the branch and keeps the stash. A mission is only told what happened; it never has to run anything. OpenSpec skills and commands that Specrails generates (for example `.claude/skills/openspec-*/SKILL.md`) are not treated as your changes: on a conflict they keep the integrated version.
- Ignored files are never stashed: if one of them collides with the delivery, Specrails asks you to move it first.
- If the app stops between saving and restoring, it restores your changes the next time the project opens (only while the same branch is checked out).

## Work on an integration branch {#integration-branch}

Each repository can have an integration branch, for example `staging` (**Project settings → General → Repositories and folders**). New rails and missions branch from it, and **Integrate locally** merges into it.

- **New work starts from the newest version.** Specrails fetches `origin` first. If your local branch has integrated commits that `origin` does not have yet, new work starts from your local branch, so it includes what you integrated but have not pushed. If each side has commits the other lacks, it starts from your local branch and logs a warning: pull to include the others.
- **Push after integrating locally** (in the repository's settings) makes **Integrate locally** also push the integration branch to `origin`, so other people and other computers start from it too. The push is never forced: if `origin` has moved on, the integration stays on this computer, and the toast and the card say the push failed with the command to finish it. It is off by default. From an agent: `specrails_projects` `repository_update` with `options.pushAfterLocalMerge`.
- **Catching up after a release.** With that option on, **Integrate locally** first fast-forwards your local integration branch when `origin` moved on and your branch only lags behind (for example after a release brought `main` back into `staging`), so the integration builds on it and the push lands. It never merges or forces: a branch with its own unpushed commits, or uncommitted changes the fast-forward would overwrite, stay as they are and the push reports it.

## Time and cost forecast {#launch-forecast}

Before you press Launch, a rail can show how long runs like this usually take and, where it is meaningful, what they usually cost, for example *Usually 6–9 min · $2–4 for runs like this*.

The range is the middle half of your own history: the 25th to 75th percentile of completed runs in this project that used the same loop or command and the same engine. It needs at least 5 comparable runs. Until then the line reads *Not enough history yet* instead of a guess. Only costs the provider reported are used; estimated costs are left out. It is an estimate, never a bill.

The dollar figure shows only when the engine is known to bill per use (for example an API key). On a subscription plan, or while the billing mode is not known yet, only the time shows. When the rail holds several specs the band is for one spec and says *(per spec)*. If today's spend plus the top of the range could reach your daily budget, the line adds *May pause at budget* with a link to the budget settings. If today's budget is already used up, Launch asks you to confirm first, because the run would pause until it resets.


## Usage limits {#usage-limits}

Subscription plans cap how much you can use in a 5-hour and a weekly window. The app reads that limit from the provider while your runs work, so it knows the exact time a window resets instead of guessing from the provider's wording.

- **Status bar.** The usage meter shows the provider closest to its limit; it turns amber at 80 % and red at 90 % of a window, naming the provider. Settings ▸ Subscription usage reads the same figures. When the provider refuses requests it reads *limit · resets 15:00*, and a notification says so once (category **Spending limits** in Settings ▸ Notifications).
- **Launch checks.** **Launch all** checks, in a second or two: free disk where the worktrees live (it refuses under 1 GB and warns under 5 GB), whether each engine and GitHub are signed in, and how much quota is left. Launching N rails into a window at 80 % or more, or into a refused one, shows a warning with the reset time. A failed check blocks the launch until you fix it.
- **Paused at the limit.** When a run hits the limit it pauses instead of failing. It resumes on its own at the reset, and retries the step the provider refused. Turn that off for one run with **Don't resume on its own**, resume it right away with **Resume now**, or, for a loop whose steps the app runs, **Continue now with** another provider; the new provider receives what was done so far as context, never as instructions. The pause survives a restart. A run never starts while the computer sleeps: it waits until it has been awake for two minutes.
- **Missions.** A mission turn that hits the limit leaves a card with the reset time. It never continues on its own: choose **Continue at 15:00** or **Continue now with** another provider.

After three refusals in a row the run stops with the provider's own message, as before.

## Where to go next

- [The Loop Builder](the-loop-builder) — what a rail runs, and how to build your own loops.
- [The Job Detail view](the-job-detail-view) — phases, live metrics, spec cards.
