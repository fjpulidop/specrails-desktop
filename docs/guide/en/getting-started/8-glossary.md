# Glossary {#glossary}

Coming from Claude Code or Codex? Specrails keeps the way you already work, a conversation with an agent about your repository, and adds a few words around it. Each one maps to something you know.

| Specrails | In your CLI | What Specrails adds |
| --- | --- | --- |
| Mission | Your chat | Kept per project, with its history and the Specs it defined |
| Intent | What you tell the agent before it starts | Written down on one card, with what will be true when it is done, and read with fresh eyes before it is built |
| Spec | The prompt you would paste | Saved, with criteria that each need a proof before delivery |
| Rail | A session you leave running | The agent builds a Spec alone, within its rules, until it is delivered |
| Chain | Several sessions one after another | Specs built in order on one branch, ending in one pull request |
| Board | Your issue list | Every Spec with its state, and the rails building them |
| [Cloud profile](../cloud/1-profiles.md) | What you copy by hand to your other computer | The same projects, Specs and missions on all your computers, and on your phone |

## Mission {#mission}

A mission is your chat: one conversation with an agent, pinned to a project, as in Claude Code or Codex. You choose the provider, the model and the effort. The agent reads your repository and answers in your words. A mission keeps its whole history, so you can come back to it. See [your first mission](../missions/1-first-mission.md).

## Intent {#intent}

An Intent is what you want, written down before anything is built: what will be true when it is done, how each thing is checked and what was decided for you. The agent writes it after looking at your project; you answer what only you can decide and say yes once. Auto Check reads it first, to make sure that someone who never saw the conversation could build it. With your yes it becomes a Spec. See [from Intent to Spec](../missions/2-from-intent-to-spec.md).

## Spec {#spec}

A Spec is a saved Intent: what to build and why, never how. Its criteria change only by amendment. While it is built it gathers decisions, proofs, verifications and reviews, and its delivery ends in a pull request. See [Specs and the Board](../specs/1-specs-and-the-board.md).

## Rail {#rail}

A rail is a Spec being built alone: the same agent and the same conversation, with nobody present. A supervisor keeps the agent going and holds it to the Spec's rules: a time and spend limit, the project's checks and a few more. You can leave several rails working overnight and look at what they delivered in the morning, on the app or on your phone. Write in its conversation and it goes on live, with you. See [live or alone](../building/1-live-or-alone.md).

## Chain {#chain}

A chain is several saved Specs built one after another, on one branch, ending in one pull request. The next one starts when the one before it is delivered and its checks pass. See [chains](../building/4-chains.md).

## Board {#board}

The Board shows your Specs, each with its state, and the rails building them. Mission is for talking; the Board is for seeing everything at once. Switch between them at the top of the sidebar. See [find your way around](5-the-dashboard-tour.md).

## What appears when {#interface-level}

A new install starts as a chat: a mission with your repository, as in your CLI. The rest appears when it becomes useful:

- **Specs**: once a Spec or a chain of Specs exists.
- **Rails**: once a Spec is built alone on a rail.
- **The Board**: with either of them.

Opening any of them once keeps it. To see everything now, choose **Show everything** at the bottom of the sidebar, or **Settings ▸ Appearance ▸ Interface ▸ Show everything**. An install that was already in use keeps the full interface. MCP clients can change the same setting with `specrails_settings` (section `interface`).

The "Coming from Claude Code or Codex?" notes show once each, the first time you meet a concept. **Show the tips again**, in the same settings, brings them back.
