# Explore your code {#code-explorer}

**Code** lets you read your project's files and see what Specrails changed in them, and why. It is read-only: to edit a file, use your editor or ask the agent. **Copy file path** copies where the file is. The **Files** pane in a mission works the same way.

## Find your way

The left side has three views:

- **Files**: the file tree. **Touched by AI** shows only the files Specrails changed; **All files** shows everything.
- **Search**: finds files by name (**File names**) or text inside them (**Contents**), in one repository or all.
- **Activity**: the changes each run made, grouped by repository and run. It includes work that is not merged yet.

In a project with several repositories, check which one you are in: the same path can exist in two.

## Understand a file

A summary in plain language appears above the code. **Generate summary** writes it, and **Regenerate summary** updates it. A **Stale** mark means the file changed after the summary was written.

Under the code, **Construction story** lists every spec that built the file. **Explain this change** writes a short explanation of one of them.

Summaries and explanations use AI. **Settings ▸ Code** sets their language and a **Monthly limit (USD)**.

## Follow a spec

It also works the other way: open a spec to see the files it touched. Each recorded change shows what that run did, so it can differ from the file as it is today. See [the run's details](../pipeline/2-the-job-detail-view.md) for the rest.
