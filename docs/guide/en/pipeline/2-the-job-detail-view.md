# The Job Detail view

Click any job card on the **Jobs** page and you land here: the cockpit for a single rail run. It's built around one promise — **the live numbers you see are real, never guesses.** This page walks through the phases, the live metrics, the spec cards — and the composer that lets you **talk to the running job**.

## The layout

The compact header keeps status, elapsed time, phase, actions and pipeline chips. Right below it, **one navigation row** holds everything you can look at:

- **Failure reasons** — present for a failed or canceled run with a diagnosis, and selected first. An answerable pending question also makes it available: click the header's question button to jump there and answer it, even without a diagnosis.
- **Execution graph** and **Log detail** — for loop runs, the graph of the workflow and the step-by-step log.
- **Log** — for plain jobs, the streaming log.

Beside the tabs sit only the chips the run has earned: **Verification** (with the check count, in the run's state colour) when the run recorded verification evidence — click it to see the checks and their output — and a **Details** button (bar-chart icon) when there are real figures to show. Both open as popovers, so the log always keeps the full height. The log section you last chose is remembered separately for the page and the mission window; the selected tab resets on each visit.

### Run instructions

While a run can still read them, a one-line composer is docked at the bottom of the log: type what the agent should take into account and press the send button or **⌘↵** (**Ctrl+Enter**). **Enter** adds a line. The **ⓘ** explains the rule: instructions are applied at the agent's next compatible turn; they don't answer a question or grant an approval. What you sent appears as a chip next to the composer — *1 queued*, *2 applied* — that lists each message and its status. Once the run settles the composer disappears; a past run that received instructions keeps the chip, read-only, beside the tabs.

In the desktop app, a job opened from a mission shows in **its own window**, one window per job. Press **Escape** or close the window to return; the browser version shows the same content in a modal.

## Pipeline phases

For `Implement` jobs, the run moves through the phases defined by the slash command — by default:

```
Architect ──► Developer ──► Reviewer ──► Ship
```

Each phase is a specialised agent the rail's engine invokes in your project directory:

| Phase | Agent | What it does |
|-------|-------|--------------|
| **Architect** | `sr-architect` | Plans the implementation. |
| **Developer** | `sr-developer` | Writes the code. |
| **Reviewer** | `sr-reviewer` | Reviews the output. |
| **Ship** | (varies) | Final wrap-up: tests, commit, PR draft. |

Which agent handles each phase is decided by the project's **agent profile**. The baseline trio (`sr-architect`, `sr-developer`, `sr-reviewer`) is always present; routing rules in a profile can add agents or swap which one runs a phase. The phase progress bar only appears when the command actually defines phases — jobs that bypass the pipeline (such as a Freestyle loop from the gallery) won't show one.

## Live metrics — honest by design

The compact status header shows status, elapsed time, current activity, steps and actions. Real figures and runtime continuation notes open from the **Details** button beside the tabs:

| Metric | When you see the real value |
|--------|------------------------------|
| **Duration** | **Live.** A 1-second ticker counts up while the job runs — this is the one genuinely live number. |
| **Turns** | Derived incrementally from streamed assistant events as they arrive. |
| **Tokens** | Aggregated incrementally from the same stream (tolerant of events missing usage fields). |
| **Cost** | Shown as `—` until the job exits, then revealed as the authoritative `total_cost_usd`. |

The design principle: **no approximate or estimated mid-run numbers.** Duration is real because it's just a clock. Turns and tokens are accumulated from actual streamed activity. Cost is deliberately *not* estimated while running — it shows as pending and only resolves to its final, authoritative figure when the provider reports it at job exit. If a number looks like it's waiting, that's intentional — you're being shown truth, not a projection.

The header label and icon map to the job's status, and the panel renders for `running`, `completed`, and `failed` jobs alike — so a finished job's detail view shows the same metrics frozen at their final values.

## The spec cards

The **spec header** sits between the status header and the log. It's a premium identity card showing a chip for every spec the job touched — matched from the launched command, so it reflects exactly which specs this run was about.

- **2–3 specs** — shown as a list of chips.
- **4 or more** — collapse into a compact `+ N more` mode with an expand chevron, so the header stays tidy.

Clicking a chip opens that spec's detail **over the job page** — you don't lose your place or change route. It's a quick way to re-read what a job is supposed to deliver while you watch it work. (On tablet-width screens you can even drag a spec modal aside to compare two specs side by side.)

## The streaming log

Open **Log** (plain jobs) or **Log detail** (loop runs) for the streaming log, or choose Story when narration is enabled. Raw output streams in real time over the WebSocket:

- **Auto-scroll** keeps the newest output in view (scroll up and it pauses so you can read).
- **Search** to jump to a phrase.
- **Copy** to grab the whole log.

This is the raw truth of what the AI is doing — every tool call, every file edit, every test run.

## Loop runs: the graph and the step log

For a **loop run** (see [The Loop Builder](the-loop-builder)), two tabs show the evidence.

**Execution graph** is the workflow as it ran. It is always expanded and follows the step that is running, or the one that failed:

- **The path taken is solid.** Steps the run went through are drawn solid; steps it never reached are dashed and muted. Turn on **Only the path taken** to hide the rest. A legend sits inline.
- **Inspect a step.** Select a node to list its attempts with their state and duration. Click an attempt to open its log in Log detail. **Repeat from here** sits on each finished attempt's row, so a linked run starts from exactly the attempt you picked. Technical ids are under **Trace**.

**Log detail** holds the step trail and the log, and opens on the step that failed:

- **The step strip** at the top lists only the steps the run reached, in order, with an iteration counter (`Iteration 3/10`) on the right. Chips are dimmed while pending, pulse while running, then show a check or a cross; a Decider chip also shows the verdict it routed by. Click a chip to jump to that step.
- **One collapsible box per step.** Every pass over a node becomes its own section, with the step number, its name, an iteration badge, its duration once it finishes — and its own copy button, so you can grab exactly one step's output. (The toolbar copy still takes the whole log.) Anything printed before the first step — the run banner, the worktree notice — is tucked into a **Setup** section.
- **Follow mode** is on by default: the running step stays open and auto-scrolls while earlier steps fold out of the way. The moment you scroll up or open an older step, following pauses so you can read — a floating **Resume follow** pill takes you back to live. **Expand all / collapse all** sit in the toolbar, and typing in the search box looks across every step at once.
- **Interrupted steps are honest too.** A step that never got to report an outcome — the run was cancelled or the app went down mid-step — is marked **Interrupted** with a dashed border, rather than pretending it finished.

Story, when narration is enabled, is offered inside Log detail. Graph exploration and a paused log scroll survive switching tabs.

## Talk to the running job

Every Claude job runs as a **live session** by default, so a chat composer sits at the bottom of this page — and of the job modal in mission mode. Use it to ask the running agent a question ("why did that test fail?") or to steer it mid-run ("skip the refactor, focus on the fix").

A few things worth knowing:

- **Messages queue, they don't interrupt.** Send while the agent is streaming and your message waits its turn — it runs as the next prompt, and the job keeps following its plan. A small counter shows how many messages are queued.
- **The totals line is real.** The composer shows a live `N turns · $X` summary, summed from each completed turn's actual usage — consistent with this page's no-guesses promise.
- **Two ways a session ends.** Most jobs **wrap up on their own**: the moment a turn finishes with no messages queued, the session settles and the job completes — your messages are optional steering, never an obligation. A subtle **Wrap up now** action ends it early with everything produced so far. Older **Freestyle** jobs (from before Freestyle became a gallery loop) are the exception: they idle between turns and wait for you to click **Finalize** — that's their design, a back-and-forth session you close when you're done.
- **Loop runs route to the active step.** On a custom or built-in loop, your message reaches the **AI step that is running right now**. Between steps (while the Loop Decider thinks, or a shell command runs) the composer shows a short *"Waiting for the next step…"* state — your drafted text is kept, and sending re-enables when the next AI step starts. **Settle this step** ends the current step early and lets the loop advance with what it produced.

## Diagnostic export

If [telemetry](../settings/pipeline-telemetry-and-diagnostics) was enabled for the job, an **Export diagnostic** button appears in the header. It downloads a ZIP containing:

- `job-metadata.json` — command, status, profile, plugins.
- `telemetry.ndjson` — uncompressed OTLP/JSON signals.
- `logs.txt` — the full streaming log.
- `summary.md` — human-readable highlights.
- `profile.json`, `plugins.json` — exact snapshots of what ran (when present).

Handy for sharing a run with a teammate, or filing a precise bug report.

## When a run fails

For a failed or canceled job with a diagnosis, **Failure reasons** opens with the **diagnosis card** explaining the cause and why it happened when known. When the runtime recorded which step failed, the card says so: the step, the attempt, the iteration and the time. The causes:

- **Tests failed** — the checks still fail after the correction rounds.
- **Provider limit** — the AI provider's usage limit was reached. The card says when it resets, in your own clock when the provider reported the exact time, otherwise in the provider's words. A run that is still paused at the limit shows its own card instead: when it resumes on its own, **Resume now**, and **Continue now with** another provider. See [Usage limits](1-rails-and-jobs.md#usage-limits).
- **Environment** — the machine cannot run the checks (credentials, a missing toolchain, a failing setup command). *Fix the environment* shows exactly what to run or change. When a yarn install fails only because this machine's Node is outside the range the package declares in its engines, the run retries it ignoring engines, and the log says so.
- **Port in use** — the run's own check or server could not start because another process already held its port (`EADDRINUSE`). It is not counted as failed tests. Each run worktree gets its own ports through `PORT` and `SPECRAILS_RUN_PORT_RANGE_START`/`_END`; a project that reads `PORT` never collides. Stop the other process, or have the project read `PORT`, then **Run again**.
- **Blocked**, **ran out of time**, **went quiet** and **stopped unexpectedly** name the limit or the process that stopped the run.
- **Unfinished tasks** — the run did the work but left approved tasks unticked, for example a visual check. The card lists them. **Continue** keeps the work and restarts the developer with the browser tool and the install rule for exactly those tasks; when every task left is a check only a person can make, **Continue to review** sends it to review with them as *checks by hand* in the review packet.
- **Spec rejected** — OpenSpec rejected the plan or the spec and planning could not repair it. **Edit spec and relaunch**.
- **Unknown cause** — the run's own records do not name a cause, and the app does not guess. The card leads with the AI analysis instead, labelled as such, or offers **Analyze with AI** as the first action; the end of the log stays one click away.

Under the diagnosis you get up to three ranked remedies, and only the ones that can work here, each with one line under it saying what it does to your work: **Continue**, **Continue to review**, **Edit spec and relaunch** (the spec's addenda carry your change into the next run), **Fix the environment** and **Open logs at the failure**. **Start over** waits in the **⋯** menu: it starts a fresh run from the base, and this attempt's work is not carried over (it stays in the old worktree). The same cause appears as a one-line label in the [inbox](../getting-started/the-dashboard-tour), and the mission's run card shows the same card.

Implement runs check UI and visual behaviour themselves: every run gets a headless browser tool (`$SPECRAILS_BROWSE`) that opens the app on the run's own port, or a page of the repository, at desktop and phone sizes, and returns screenshots the agent reads. A check only a person can make (taste, a real device, real credentials) is planned as a *human check*: the run never fails on it, and it reaches you as a check by hand in the review packet. To check a mobile app, a run uses an installed iOS simulator when the one requested is not available.

### Continuing a run {#continue}

**Continue** is the one way forward for a failed or stopped run. It keeps everything the run did and goes on in the same worktree: a paused run resumes in place; a failed or stopped one goes on as its next *attempt*, from the step that failed or where you stopped it. It also tells the agent what went wrong: for unfinished tasks, the exact tasks with the browser tool and the rule to install what is missing; for a host problem, what was missing and how to install it; after a passing provider error, nothing (the same step simply runs again).

A run you stopped says so (**You stopped this run**) and offers the same **Continue**, never a relaunch from scratch.

Attempts of the same work are one unit. The run window shows where this one stands, for example *Attempt 3 of 4 · continued from the Developer step of attempt 2*; click it to see every attempt, open any of them, and what changed between them (who continued it, from which step, the guidance sent). The inbox, the live board, the jobs list and **⌘K** show the latest attempt only, with its number: an earlier failed attempt that a later one took over no longer counts as something that needs you.

When the cause is known and more work can fix it (unfinished tasks, a missing tool, a passing provider error, a stalled attempt), Specrails continues **once** by itself and writes *Specrails continued automatically* in the run's history. It never does for credentials or secrets, policy denials, spend limits, usage limits, a stop you chose or the same failure twice. Turn it off in **Settings → Specrails agents → Continue failed runs**.

When the AI analysis below suggests a next step that is one of these remedies, it shows as a button beside the step.

### AI analysis {#ai-failure-analysis}

Below the card, an **AI analysis** reads the log and explains why the run stopped: the cause, **What to do**, and the lines **From the log** it relied on, quoted word for word. It runs on the same provider and model that ran the job, so your account can always run it. It starts on its own, except when the provider's limit was the cause; then press **Analyze with AI**. The analysis is saved with the job. If the log changes afterwards, it says so and offers **Analyze again**.

The analysis is labelled as an AI reading and never replaces the card: the diagnosis, its cause and its remedies stay what the app recorded. Check the lines it cites before acting on it. Its cost counts under **Support** in [Analytics](../insights/analytics-and-cost-tracking).

## Where to go next

- [Rails & jobs](rails-and-jobs) — launching and queueing.
- [Analytics & cost tracking](../insights/analytics-and-cost-tracking) — turn per-job costs into project analytics.

## After a workflow restart

After a crash, resume the saved workflow with its original configuration and repositories. An interrupted write requires selecting the exact attempt after inspecting the worktree diff. Completed steps are reused. A provider call whose response was lost remains counted as interrupted with unknown usage; it is never reported as free. If the original delivery cannot be proven from saved records, recovery shows an error and preserves the worktree.

When a decision step pauses for a question, resuming reuses its saved decision and sends the human answer to the following step. It does not call the model again for that same decision. A paused prompt can need another model turn to act on your answer.

## History retention

Saved executions are kept indefinitely by default. In **Saved executions → History retention**, a project can keep them for 1 to 3650 days instead. Nothing is deleted in the background: save the policy, choose **Preview cleanup** and review each run and its reason before **Delete expired history**. A run stays protected while it is active, waiting for your answer or approval, has an interrupted write, has an open delivery or a fork that still depends on it. Only runtime history under the project's Specrails storage is removed; your repository, worktrees, job log and cost records remain. An expired run shows as **Expired** and can no longer be resumed or forked. Core versions still used by a surviving run are always kept.
