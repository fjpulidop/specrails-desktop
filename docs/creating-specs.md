# Creating specs

A **Spec** is a piece of work with acceptance criteria: what has to be true when it is done, worded so anyone can look and answer yes or no. One agent builds it, Specrails checks it, and it is delivered as a pull request.

## From a conversation to a Spec

Every Spec starts in a mission (a conversation with the agent). **New spec** on the board (also `⌘↵`, or **New spec** in ⌘K) opens a mission in the current project.

1. **Define the Intent.** You talk it through with the agent, which reads the project but changes nothing. When the idea is clear, the agent presents an **Intent**: title, problem, outcome, criteria, constraints, what is out of scope and the open questions. Its card appears on the board with the state **Intent**.
2. **Settle it.** In the Spec panel you edit any field, accept the criteria the agent worded, and answer each open question or leave it to the agent (it then decides and records why). Each criterion says who can tell it is met: it **can be checked**, or it is **for you to judge**.
3. **A fresh reader reads it.** Before saving, a separate model that has not seen the conversation reads the Intent and marks what cannot be observed, what no criterion covers and what it would have to guess. You take a suggestion, add it as a criterion, or dismiss the mark. After the first read it only reads what changed. **Auto Check** does all of this for you, pass after pass, until the Spec is saved.
4. **Save as Spec.** Saving is yours. From then on the criteria (`C1`, `C2`…) change only through amendments (`A1`…), which you see and accept or reject. Decisions (`D1`…), proofs and review findings (`R1`…) are added to the Spec as the work goes on. Identifiers are never reused.

A card that existed before criteria is read as an Intent to complete; nothing is written to it until somebody changes it.

## Building it

A saved Spec is built in one of two ways:

- **Build it live (With you).** The agent works in the conversation while you are there. It asks before it amends a criterion, fixes something outside the Spec or delivers.
- **Launch on a rail (On a rail).** The agent builds it alone. A supervisor keeps it going within the Spec's rules: a time and spend limit, what it may do on the machine, never weakening tests to pass, stopping when it needs something only a person has, stopping when it makes no progress, and stopping when Specrails itself keeps failing. You set the rules in the launch dialog; **Also use these rules for the next Specs of this project** saves them as the project's rules.

Either way, delivery waits until every criterion has a proof, the checks pass on the host (run by Specrails Core), and an independent review approves. Then Specrails commits, pushes and opens a draft pull request whose description it writes from the Spec. A repository with no remote gets a commit on the Spec's branch instead.

A stopped Spec can be taken up live, relaunched with more margin, or discarded. A delivery can be taken back, which closes its pull request.

## Chains

A **chain** is several saved Specs in order. Launched together, they are built alone one after another: the next starts when the one before is delivered and its checks pass. They share one branch and end in one pull request. Use **Add to a chain…** on a Spec, or let a mission plan one. A chain can be held, reordered, renamed or dissolved (its Specs stay as they are).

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
