# What is Specrails

Specrails turns what you want into a change you can check. You talk with an agent in a **mission** until what you want is clear, save it as a **Spec**, and one agent builds it in its own copy of your code until it is delivered as a pull request.

## The path of a change

1. **Talk.** Open a mission and say what you want. The agent reads your project and asks what it needs. See [your first mission](../missions/1-first-mission.md).
2. **Define.** The agent writes it down as an **Intent**: what will be true when it is done, and how each thing is checked. You answer what only you can decide and say yes once: it becomes a **Spec**. See [from Intent to Spec](../missions/2-from-intent-to-spec.md).
3. **Build.** One agent builds the Spec on its own branch, in its own checkout: **live**, with you in the conversation, or **alone, on a rail**, within the rules you set. See [live or alone](../building/1-live-or-alone.md).
4. **Deliver.** The agent proves each criterion, Specrails runs the project's checks, another agent reviews the change, and the work is delivered as a draft pull request. See [verification, review and delivery](../building/3-verification-review-and-delivery.md).
5. **Decide.** You merge the pull request, or close or discard the Spec. What waits for you shows in the [inbox](7-the-inbox.md).

The agent works in its own checkout, never in your project folder, and nothing reaches your main branch unless you merge it.

## What runs where

Specrails is one app. It works through a coding CLI you install and sign in to (Claude Code, Codex, Gemini or Kimi) or through a local engine you connect. Its engine, **Specrails Core**, is built in: you never install it or add it to your repositories. **Settings ▸ Updates ▸ Specrails Core** shows the version in use. See [updates](../settings/5-updates.md).

Your projects, missions and Specs are kept on your computer. Model calls go to the provider you choose and can cost money. See [where your data lives](../settings/4-where-your-data-lives.md).

If you work on more than one computer, a [cloud profile](../cloud/1-profiles.md) keeps the projects you choose in step between them, encrypted, and shows them on your phone.

Continue with [installation](2-installing-and-first-run.md).
