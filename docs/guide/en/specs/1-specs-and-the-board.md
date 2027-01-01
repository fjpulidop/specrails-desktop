# Specs and the Board {#specs-backlog}

A Spec is the agreement for a change: the problem, the outcome and the acceptance criteria. Your project's Specs form one list, shared by missions and the Board.

## Where a Spec comes from

Every Spec is born from a conversation. **New Spec** on the Board (**⌘↵**) opens a new mission in the project; the agent writes the [Intent](../missions/2-from-intent-to-spec.md), and your yes saves it. An Intent that waits for your yes already shows on the Board.

## Its state

Each card shows the state of its Spec:

| State | What it means |
| --- | --- |
| **Intent** | Waits for your yes |
| **Saved** | Ready to build |
| **Being built** | An agent builds it with you. One it builds alone shows the state of its [rail](../building/1-live-or-alone.md#rails-list), such as **Working alone** |
| **Stopped** | Built alone, it stopped; the card says which rule stopped it |
| **Delivered** | Its pull request is open |
| **Closed** | Its work is in: the pull request was merged, or you closed it |
| **Discarded** | Dropped; it can be restored |

A Spec in a [chain](../building/4-chains.md) shows its place in it, such as **2/3**. Choose a state above the board to see only those Specs.

A card follows its Spec. Moving a card by hand moves its Spec only where that makes sense: to discarded, or to closed when it is delivered. Other moves are refused, because a Spec changes state as it is built.

## Open a Spec

Click a card to read the Spec as a document: the problem, outcome and criteria, the decisions and amendments, the proof of each criterion, the review findings, the rules it had, its pull request and a link to its conversation. See [inside a Spec](2-inside-a-spec.md).

## Organize the board

Search by title, number or label, narrow the list with **Filters** and save the arrangement with **Views**.

To act on several Specs at once, select them with `x`, Ctrl/Cmd-click or Shift-click. A bar lets you label, prioritize or delete them.

## Recently deleted {#recently-deleted}

Deleting or relabelling a Spec happens at once, with no confirmation. An **Undo** message appears for a few seconds, and **Cmd/Ctrl+Z** does the same.

A deleted Spec or mission stays in **Project settings ▸ Recently deleted** for 30 days. There you can restore it or delete it for good. Deleting a Spec that is being built stops its build. Its chain goes on without it, and has it back in its place if you restore it. Deleting is not discarding: a discarded Spec stays on the Board, with its work.
