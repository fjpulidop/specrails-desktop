# Inspect a run before retrying

Open a run from **Jobs**, a rail or a mission to see what it is doing, what it needs from you and why it stopped.

## What the page shows

The top line shows the status, the time and the current step. Below it are the tabs:

- **Failure reasons**, if the run failed. It reads **Continue** if you stopped it.
- **Execution graph**: the path the run took. Choose a step to see its attempts; **Only the path taken** hides the rest.
- **Log detail**: each step with its output. The **Steps**, **Story** and **Log** views show more or less of it. Scroll up to read, and use **Resume follow** to go back to the live step.

A simple job has one **Log** tab instead of the graph. Next to the tabs, **Details** shows the cost, turns and tokens. The cost is the provider's real figure, so it may appear only at the end.

The page of a finished run separates **Implementation**, **Validation**, **Archive** and **Delivery**. A run can finish without its spec being met, so look at **Validation** and not only at whether the run succeeded.

## Guide a run

- **Pause** stops after the current step; **Resume** continues the same run. Some runs cannot pause.
- **Stop run** ends it. The work is kept and you can continue it later.
- If the run accepts instructions, write one under the log. The agent reads it at its next turn.

If the run asks you something, the question appears above that box, and also in the inbox and the mission. Choose an option or write your answer. It may be about a [failing check or a change nobody requested](../missions/3-review-and-delivery.md#run-questions).

You choose the reasoning effort before launching, on the mission's launch card or on the rail, when the loop and the engine allow it.

## When a run fails

**Failure reasons** says what happened and where, for example failed tests, a usage limit, a missing tool, a port in use, unfinished tasks or a timeout. If the records do not say, it shows **Unknown cause**. Under it are the ways forward that can work, each with what it does:

| Action | What it does |
| --- | --- |
| **Continue** | Keeps all the work and goes on from the step that failed |
| **Continue to review** | Sends it to review, with what is left as checks for you to do |
| **Edit spec and relaunch** | Opens the spec; launch it again after changing it |
| **Fix the environment** | Shows what your computer needs and the command to run |
| **Start over** | Runs again from the beginning, without this attempt's work. It is in the **⋯** menu |

A **port in use** is not a failure of the change: stop the other process and run it again.

Under the card, **AI analysis** reads the log and explains the cause, quoting the lines it used. It can suggest choices under **Pick how to go on**; click one, or write your own with **Other instruction…**. It is an AI's opinion, so check the lines it quotes.

If a run stops the same way several times, the page says so. Choose another way forward instead of repeating it.

## Attempts

Each time you continue, the run becomes a new attempt of the same work. The page shows which one you are looking at and lets you open the others; only the latest counts as pending.

When Specrails knows how to fix a failure, it continues once by itself and says so. It never does this for credentials, spend or usage limits, or a run you stopped. Turn it off in **Settings ▸ AI providers ▸ Continue failed runs**.

To repeat part of a loop, choose a finished attempt in the graph and **Repeat from here**.

## Saved runs

Open **Saved runs** on the **Jobs** page to continue a run after the app closed or crashed. If a step was interrupted while changing files, look at its changes first and choose which steps to continue. Completed steps are not repeated.

Runs are kept indefinitely. To delete old ones, open **History retention**, set the days, save, and use **Preview cleanup** before **Delete expired history**. Active runs and pending deliveries are never deleted. The job log and costs always stay.

## Compare and report

In **Jobs**, **Compare 2 jobs** shows two runs side by side. To report a problem, see [diagnostics](../settings/3-pipeline-telemetry-and-diagnostics.md).
