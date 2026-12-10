# See what you spend

Analytics shows where your AI spend goes and lets you set limits on it.

## Read the Analytics page

A project's **Analytics** page counts every AI call in that project: rails, loops and jobs, spec writing, file summaries, failure analysis, and the mission and Intent turns pinned to the project. Missions with no project pinned are counted only in the all-projects view. Each call belongs to one of five categories that say why it was spent: **Implementation**, **Missions**, **Specs**, **Code** and **Support**.

From top to bottom you find:

- **Spending**: the total for the period, compared with the one before.
- **Where the money went** and **Daily timeline**.
- **By provider** and **Models**.
- **Spend limits**.
- **Top specs**: the most expensive ones.
- **All invocations**: every AI call, one per row.
- **More breakdowns**: time to decision, loop economics and other comparisons.

Filter by period, category and engine at the top. The export menu downloads a summary or every row, as CSV or JSON, with the same filters. A spec's own cost appears under its title. For every project together, choose **All-projects analytics** in the title bar.

## Compare like with like

Inspect the run's provider, model, duration, tokens and cost where available. An unavailable amount is not a free run. Estimated cost (engines that do not report it) is marked as such, and when every engine is on a subscription plan the total is an API-equivalent estimate, not money charged. Provider subscriptions, account limits and external tool charges are separate from Specrails' local history.

Compare runs with similar scope and acceptance criteria. Include retries and review work: a low-cost first attempt can produce a more expensive final result. Failed and aborted runs stay out of cost averages but count in the run total and failure rate.

## Set spend limits {#daily-budget}

Open a project's **Analytics** and go to **Spend limits**. You can set:

- **Daily, weekly and monthly limits**, for this project or for the whole app. They follow your local time.
- **A per-run limit.** A run pauses and asks you when its own cost reaches the amount.

Leave a box empty for no limit. The lower of the project and app-wide limits applies.

When a limit is reached, the queue pauses, rails do not launch and a loop in progress stops between steps. Your inbox then offers **Raise limit**. A loop that only waits for the daily limit continues by itself the next day.

The per-run limit is checked before each AI step, so one very expensive step can still pass it. **Month-end projection** and **What if: price it on another model** are estimates. On a subscription plan the panel shows turns and plan limits instead of dollars.

## Check your provider's own limits

Your provider's limits are separate, and everything you use on that account counts, outside Specrails too. The status bar and **Settings ▸ Subscription usage** show each usage window and when it resets. See [AI providers](../integrations/1-ai-providers.md).
