# What is Specrails

Specrails is an app for turning a software idea into a precise spec, an implementation and a delivery you can review. You start in Mission, where you work by talking to an agent. The Board shows the same project as specs and rails. See [Mission and Board](5-the-dashboard-tour.md).

## Your first path

1. Install the app and sign in to an AI provider.
2. Try the [sample project](3-try-the-sample-project.md), [add your own project](4-adding-your-first-project.md), or [create a new product](8-create-a-new-product.md) from an idea.
3. Open a mission and describe the problem. The agent agrees an [intent](../missions/6-intent-mode.md) with you before it writes a spec.
4. Explore the change with the agent, or delegate the spec to a rail and watch its evidence.
5. Review each affected repository before accepting its delivery.

A mission can explore, inspect files, operate the browser and supervise processes as well as implement. A spec records what must change; a loop defines how the work proceeds. These are separate decisions.

## What runs where

Specrails is one app. Desktop includes its engine, **Specrails Core**: when you add a project, Desktop uses Core to prepare the workflow files your provider needs, and the built-in Implement loop uses Core to plan, develop, verify and review the change before handing the result back to Desktop. Desktop owns everything around it: missions, the Board, worktrees, commits, pull requests and history.

Desktop and Core work through a coding CLI that you install and sign in to (such as Claude Code or Codex CLI), or through a local OpenAI-compatible engine that you connect. Local project history does not mean model calls stay on your machine: provider calls and configured integrations can send context and incur charges.

## Core is built into Desktop

Core is not a separate product. You don't install it, run it from a terminal or add it to your repositories. Desktop includes a tested version; **Settings ▸ Updates ▸ Specrails Core** shows the version in use and applies Core updates to all your projects. See [updates](../settings/5-updates.md).

This guide describes the current product workflow. Check your installed version and [release notes](https://github.com/fjpulidop/specrails-desktop/releases) if a control is unavailable.

Continue with [installation](2-installing-and-first-run.md) or [your first mission](../missions/1-first-mission.md).
