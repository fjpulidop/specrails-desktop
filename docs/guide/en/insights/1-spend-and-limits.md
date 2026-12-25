# See what you spend

Analytics shows where your AI spend goes and lets you set limits on it.

## Read the Analytics page

A project's **Analytics** page counts every AI call in that project: building Specs (the agent, the fresh reader and the reviewer), the missions pinned to the project, and code explanations. Missions with no project pinned are counted only in the all-projects view.

From top to bottom you find:

- **Spending**: the total for the period, compared with the one before.
- **Where the money went** and **Daily timeline**.
- **By provider** and **Models**.
- **Spend limits**.
- **Top specs**: the most expensive ones.
- **All invocations**: every AI call, one per row.

Filter by period, category and engine at the top. The export menu downloads a summary or every row, as CSV or JSON, with the same filters. What a Spec has spent also shows in its panel, against its own limit. For every project together, choose **All-projects analytics** in the title bar.

With projects in a cloud profile, you can also see [what all your computers spent](../cloud/2-several-computers.md#spending).

An unavailable amount is not a free call. Estimated cost (engines that do not report it) is marked as such, and when every engine is on a subscription plan the total is an estimate of what it would cost per use, not money charged. Provider subscriptions and external tool charges are separate from Specrails' own records.

## Set spending limits {#daily-budget}

Open a project's **Analytics** and go to **Spend limits**. Set **daily, weekly and monthly** limits for this project, and for the whole app. They follow your local time. Leave a box empty for no limit. The lower of the project and app-wide limits applies. **Settings ▸ Advanced** also shows the app-wide daily limit.

Limits count on [each computer separately](../cloud/2-several-computers.md#spending), also for a project in a cloud profile.

While a limit is used up:

- Specs built alone wait, and go on by themselves once the limit resets or you raise it.
- Launching a Spec alone is refused.
- Building live goes on: you are there to watch it.

Your inbox shows the reached limit with **Raise limit**.

Each Spec also has its own limit of time and spend, set when you launch it. See [rules and limits](../building/2-rules-and-limits.md).

**Month-end projection** and **What if: price it on another model** are estimates. On a subscription plan the panel shows turns and plan limits instead of dollars.

## Check your provider's own limits

Your provider's limits are separate, and everything you use on that account counts, outside Specrails too. The status bar and **Settings ▸ Subscription usage** show each usage window and when it resets. A Spec built alone that reaches one pauses and resumes when it resets. See [AI providers](../integrations/1-ai-providers.md).
