# Drafts, contracts and frozen scope

A draft is a spec you are still working on. Once you launch a spec, the run keeps its own copy, so editing the spec later does not change work already under way.

## Drafts

Choose **Save as draft** in an [Explore](3-add-spec-explore-mode.md) conversation to keep it for later. The draft appears on the board with a **Draft** label and may have no priority yet. **Continue editing** reopens the conversation where you left it. Drafts are never deleted automatically.

## The Contract Layer

The Contract Layer is an optional addition that makes a spec more precise for the agents. It has five sections:

- **Naming contract**: the exact names to use.
- **Data shapes**: what the data looks like.
- **State machine**: the states the feature goes through.
- **Invariants**: what must always be true.
- **File touch list**: the files it should change.

It helps most when the change has to fit closely with existing code. A small, independent change does not need it.

To add it, turn on **Enrich with Contract Layer** in **Fine-tune** when you create the spec, or choose **Max** or **Desktop** in [the context slider](3-add-spec-explore-mode.md#context-scope). If it fails, a message offers **Retry**. In the spec, a **Contract Layer** block shows how many of the five sections have content.

Treat the list of files as a proposal, not a fact.

## Change a spec that is already running

Editing the spec changes future runs, not the one in progress. To correct work already done, use **Ask for changes** on its [delivery](../missions/3-review-and-delivery.md) or [add an addendum](1-specs-and-the-backlog.md) to the spec. For a different goal, update the spec and launch it again.
