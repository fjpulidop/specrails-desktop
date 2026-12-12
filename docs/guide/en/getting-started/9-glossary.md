# Glossary {#glossary}

Coming from Claude Code or Codex? Specrails keeps the way you already work, a conversation with an agent about your repository, and adds a few words around it. Each one maps to something you know.

| Specrails | In your CLI | What Specrails adds |
| --- | --- | --- |
| Mission | Your chat | Kept per project, with its history, receipts and the work it started |
| Intent | A session on its own branch | Its own worktree, then a check and a pull request when you hand it off |
| Spec | The prompt you would paste | Written down, with acceptance criteria that are checked |
| Rail | A script that runs a session for you | Builds and delivers a spec, in parallel with other rails |
| Loop | The steps of that script | Reusable recipes: plan, build, check, review |
| Board | Your issue list | Specs and rails side by side, and the work running on them |

## Mission {#mission}

A mission is your chat: one conversation with an agent, pinned to a project, as in Claude Code or Codex. The agent reads your repository and answers in your words. A mission keeps its whole history, so you can come back to it, and it shows the work it started (runs, deliveries, processes) in the same place.

## Intent {#intent}

An Intent is a Claude Code or Codex session in its own worktree that Specrails can verify and deliver. You build the change together in the chat while your branch stays untouched. When you are happy, **Hand off** turns what was built into a spec, checks it and prepares a pull request.

Before any spec, the agent agrees an *intent* with you: a short card with the problem, the outcome and how you will know it worked. From that card you choose **Explore** (an Intent session) or **Delegate** (the agent writes the spec and a rail builds it). See [Intent mode](../missions/6-intent-mode.md).

## Spec {#spec}

A spec is the written brief of a change: a title, what and why, and acceptance criteria. Think of the prompt you would paste into a session, kept, versioned and checkable. Rails build specs and check the result against their criteria. See [specs and the backlog](../specs/1-specs-and-the-backlog.md).

## Rail {#rail}

A rail is a reusable pipeline that builds and delivers a spec. It runs a loop in an isolated worktree and ends in a pull request or a local merge that you decide on. Several rails run in parallel, each on its own copy of the repository, so you can leave work running overnight and review it in the morning, from the app or from your phone. See [rails and jobs](../pipeline/1-rails-and-jobs.md).

## Loop {#loop}

A loop is the recipe a rail runs, step by step: for example plan, build, check and review. It is what you would otherwise type into a session one prompt at a time. Use the built-in loops or make your own in **Loops**. See [the Loop Builder](../pipeline/5-the-loop-builder.md).

## Board {#board}

The Board shows your specs and rails side by side, like an issue list that also runs the work. Mission is for talking; the Board is for seeing everything at once. Switch between them at the top of the sidebar. See [Mission and Board](5-the-dashboard-tour.md).

## What appears when {#interface-level}

A new install starts as a chat: a mission with your repository, as in your CLI. The rest appears when it becomes useful:

- **Specs and the Board**: once a spec exists (the agent writes one, or your repository already has them).
- **Rails and Jobs**: once a spec sits on a rail or something has run.
- **Intent**: the first time the agent offers one, usually when you ask for a change you want built in isolation or in parallel.
- **Loops**: once you make a loop or a loop has run.

Opening any of them once keeps it. To see everything now, choose **Show everything** at the bottom of the sidebar, or **Settings ▸ Appearance ▸ Interface ▸ Show everything**. An install that was already in use keeps the full interface. MCP clients can change the same setting with `specrails_settings` (section `interface`).

The "Coming from Claude Code or Codex?" notes show once each, the first time you meet a concept. **Show the tips again**, in the same settings, brings them back.
