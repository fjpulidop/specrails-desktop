# Creating specs

A **Spec** is a piece of work with acceptance criteria: what has to be true when it is done, worded so anyone can look and answer yes or no. One agent builds it, Specrails checks it, and it is delivered as a pull request.

## From a conversation to a Spec

Every Spec starts in a mission (a conversation with the agent). **New spec** on the board (also `⌘↵`, or **New spec** in ⌘K) opens a mission in the current project.

1. **Say what you want.** The agent looks at the project, which it can read but not change.
2. **Read one card.** The agent presents an **Intent**. The card shows, in this order:
   - what is yours to decide: three questions at most, each with its answers and the recommended one;
   - what will be true when it is done: the criteria (`C1`, `C2`…), each with how it will be shown. The ones only you can tell are **for you to judge**;
   - what the agent will do if you say nothing, why, and the other way of doing it;
   - how you will see it working, and what to be careful with.

   The problem, what is left out, what has to be respected and what was found in the project are folded at the end of the card. You can change anything on it, or tell the agent. The Intent is on the board too, with the state **Intent**.
3. **Auto Check reads it.** A second reader, which knows what you wrote but not what the agent answered, marks what is vague, what no criterion covers and what it would have to guess. The agent settles it; what only you know becomes a question on the card. It reads twice at most, and the second time only what changed.
4. **Say yes once.** **Build it now** builds it in this conversation, **Leave it to build alone** sends it to a rail and **Just save it** leaves it for another day. Your yes accepts the criteria, takes the recommended answer of the questions you did not touch and saves the Spec. You can give it before the reading ends: it goes ahead when the Intent has been read, or stops if something came up that only you can answer. Saying it in the conversation (“go ahead”) counts too, and the Spec keeps your words. **Undo** takes it back while nothing is built.

From then on the criteria change only through amendments (`A1`…). What you ask for goes in at once, with your words; what the agent proposes, you accept or reject. Decisions (`D1`…), proofs and review findings (`R1`…) are added to the Spec as the work goes on. Identifiers are never reused.

A **small change** has a shorter card, is read once and is built with less ceremony, with the same guarantees. For something bigger, the agent presents a **plan**: several Intents in order, on one card, with one yes for all of them.

A card that existed before criteria is read as an Intent to complete; nothing is written to it until somebody changes it.

## Building it

A saved Spec is built in one of two ways:

- **Build it now (With you).** The agent works in the conversation while you are there. It asks before it amends a criterion, fixes something outside the Spec or delivers.
- **Leave it to build alone (On a rail).** The agent builds it by itself. A supervisor keeps it going within the Spec's rules: a time and spend limit, what it may do on the machine, never weakening tests to pass, stopping when it needs something only a person has, stopping when it makes no progress, and stopping when Specrails itself keeps failing. An Intent goes with the project's rules, or with the ones you set under **Limits…**; a saved Spec asks for them in the launch dialog. **Also use these rules for the next Specs of this project** saves them as the project's rules.

Either way, delivery waits until every criterion has a proof, the checks pass on the host (run by Specrails Core), and an independent review approves. Then Specrails commits, pushes and opens a draft pull request whose description it writes from the Spec. A repository with no remote gets a commit on the Spec's branch instead.

A stopped Spec can be taken up live, relaunched with more margin, or discarded. A delivery can be taken back, which closes its pull request.

## Chains

A **chain** is several saved Specs in order. Launched together, they are built alone one after another: the next starts when the one before is delivered and its checks pass. They share one branch and end in one pull request. Use **Add to a chain…** on a Spec, or let a mission plan one: **Build the plan** accepts its Specs and launches the chain. A chain can be held, reordered, renamed or dissolved (its Specs stay as they are).

## The board

- **Search** narrows by title, number, label or Jira key. `/` jumps to it, `Esc` clears it.
- **Filters** by label, and on Jira-linked projects by epic, sprint and Jira status.
- **Status**: **Active** (default), **All**, or one status, each with a live count.
- **Sort and view**: default, Spec number, priority (and Jira key on Jira projects); List or Post-it view.
- **Views** save the current status, filters, sort and density per project, with a shareable link.
- **Select several** cards to move, label, set priority or delete them together.
- **Compare** opens a second Spec side by side from the detail view.

Filters and the status pick are remembered per project.

## Right-click menu

- **Delete spec**: applies at once with **Undo** (also `⌘Z` / `Ctrl+Z`) for a few seconds. The Spec goes to **Settings → Recently deleted** for 30 days. If it is being built, its build stops first.
- **Change status**: only what the Spec allows. **Discarded**, **Closed** once it is delivered, **Restore** when it was discarded. A closed Spec has no moves left.
- **Set priority**.

On a Jira-backed Spec the first item is **Move to `<status>`**, which moves the linked issue, with a separate discard flow.

## Where it is kept

- The board's cards are in the project's spec store, `local-tickets.json`, outside the repository under `~/.specrails/projects/<slug>/` (older projects keep it in `<repo>/.specrails/`).
- Each Spec is a record beside its card: `~/.specrails/projects/<slug>/specs/<id>/spec.json`, with a readable `spec.md`. Its checkouts, verifications and supervisor log are in the same folder; nothing is written inside your repository.
- A file watcher picks up outside edits and the board updates at once.

## See also

- [Tracking cost](tracking-cost.md)
- [Projects with several repositories](multi-repo-projects.md)
- [MCP server](mcp.md): the same flow from Claude Code or Codex.
