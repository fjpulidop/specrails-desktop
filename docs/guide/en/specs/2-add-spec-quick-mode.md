# Create a spec with Quick or Raw

Quick turns a clear request into a spec you can review. Raw saves exactly what you write, without using AI. If you know the problem but not the solution, use [Intent](../missions/6-intent-mode.md), the mode **New spec** opens in.

## Quick: let the AI write it

1. Click **New spec** and choose **Quick**.
2. Say who needs the change, what should happen and how you will check it. Attach mockups or documents, or use **From a website** to capture part of a web page.
3. In a project with several repositories, choose which ones it changes.
4. Press **Generate spec**. A message shows the time; **View** opens the spec when it is ready.

The **Context:** line shows how much of your project the AI reads before writing. Open it to move the [context slider](3-add-spec-explore-mode.md#context-scope): more context takes longer and costs more, but the spec fits your code better.

Inside it, **Fine-tune** has **Enrich with Contract Layer**, which adds the exact names, data and files the change should use. See [the Contract Layer](4-drafts-and-contract-layer.md).

Read the result before you launch it. Correct anything the AI assumed.

## Raw: write it yourself

Choose **Raw**, write or paste the spec, set the title, priority and labels, and press **Create**. No AI runs. You can add an intent later from the spec.

## Saving does not launch anything

The spec goes to the backlog. To build it, put it on [a rail](../pipeline/1-rails-and-jobs.md). If there are decisions left to make, continue in [Explore](3-add-spec-explore-mode.md).
