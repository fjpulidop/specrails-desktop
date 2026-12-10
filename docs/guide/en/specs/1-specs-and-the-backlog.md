# Specs and the shared backlog {#specs-backlog}

A spec is the agreement for a change: what should happen, where it ends and how you will check it. Your project's specs form one backlog, shared by missions and the Board.

## Write a useful spec

Describe the problem, the behavior you expect, the acceptance criteria and the limits. Give examples and say what happens when something goes wrong. List what the spec leaves **Out of scope**, so the agent does not add nearby ideas.

Each criterion should be something you can see or test.

## Create one

Click **New spec**. The window opens in **Intent**: describe the problem, and Specrails writes the [intent](../missions/6-intent-mode.md) and the spec for you to review. The other modes:

- [Quick](2-add-spec-quick-mode.md), for a clear request.
- [Explore](3-add-spec-explore-mode.md), to work it out in a conversation.
- Raw, to write the spec yourself with no AI.

## Organize the board

A spec is **Draft**, **Todo**, **In progress**, **On review**, **Done** or **Cancelled**, and has a priority from **Critical** to **Low**. Choose a status above the board to see only those specs; **Active** shows everything still moving and **All** shows every one.

Search with `/`, narrow the list with **Filters** and save the arrangement with **Views**.

Drag a card to move it to another status or rail. With the keyboard, press `M` on a focused card and pick where it goes.

To work on several specs at once, select them with `x`, Ctrl/Cmd-click or Shift-click. A bar lets you move, label, prioritize, put on a rail, launch or delete them. **Launch selected** gives each spec its own free rail.

## Triage: size, risk and loop {#triage}

Specrails estimates each new or edited spec that is in **Draft** or **Todo**. The label on the card shows the size (XS to XL), the recommended loop and how sure it is. Hover over it to read why, whether the change touches public APIs, data or security, and which files it will probably change. **Recalculate** repeats the estimate; hover over a card without one and click **Triage**.

A rail with no loop chosen starts with the recommended one. You can always pick another.

## Iterate with addenda

When a spec already has work behind it and you want more, use **Add addendum** instead of rewriting the description. It is a short note of one kind: change request, review feedback, clarification or constraint. Open addenda go with the spec's next launch, and the review packet says whether each one was applied.

## The spec's timeline {#spec-timeline}

Open a spec and choose **Timeline** to read its whole story: edits, addenda, missions, runs, pull requests and reviews, each with a link to where it happened. The cost appears next to what spent it; estimated amounts are marked “est.”.

**Export hand-off** saves that story as Markdown or HTML, or copies a pull request description. Anything that looks like a secret is hidden first.

## Recently deleted {#recently-deleted}

Deleting, moving or relabelling a spec happens at once, with no confirmation. An **Undo** message appears for a few seconds, and **Cmd/Ctrl+Z** does the same.

A deleted spec or mission stays in **Project settings ▸ Recently deleted** for 30 days. There you can restore it or delete it for good.

## Several repositories

A spec that changes several repositories is still one spec, with those repositories selected. Without a selection it uses the primary repository. See [one project, several repositories](../getting-started/6-multiple-repositories.md).
