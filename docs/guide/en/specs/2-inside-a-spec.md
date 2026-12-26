# Inside a Spec

A saved Spec keeps what was agreed and, as it is built, everything that happened to it. Nothing earlier is rewritten: new facts are added.

## What it holds

- **What was agreed**: title, outcome, criteria and how each one is checked, your answers, what was decided while defining it, problem, constraints, what is out of scope and, with several repositories, where it is built. If you said yes in the conversation, your words too. See [from Intent to Spec](../missions/2-from-intent-to-spec.md).
- **Decisions**: what the agent settled that the Spec did not say, each with its reason (`D1`, `D2`…). When one takes the place of an earlier one, the earlier one stays crossed out, with the one that replaced it.
- **Amendments**: a criterion added, changed or retired, with its reason. What you ask for goes in at once, with your words. What the agent proposes live waits for you to accept or reject it; alone, it applies the amendment and records it.
- **Proofs**: how each criterion is shown, a test or some evidence, or a note for you to judge.
- **Verifications and reviews**: the last run of the project's checks and every review finding.
- **The rules** it is built under, and what it has worked and spent.
- **The delivery**: its pull request, or the local branch.

## The Spec panel

In the conversation that builds it, the row above the message box opens the **Spec panel**: the same picture the agent sees.

- Each criterion and how it stands: **Nothing shows it yet**, **Has a proof**, **Verified on the current content**, **For you to judge**, or **Retired** by an amendment.
- **Left before it can be delivered**: criteria without a proof, amendments waiting for you, blocking findings, content not verified or not reviewed.
- **Last verification**, **Review**, **Decisions and amendments**, **Rules and limit** and **What the supervisor did**.
- **Waiting for you**, at the top: one row per thing you have to decide.

## What you can do with it

**More actions** in the panel or on its document:

| Action | What it does |
| --- | --- |
| **Open its conversation** | Goes to the mission that builds it |
| **Change its rules** | The limit and the other [rules](../building/2-rules-and-limits.md) for this Spec |
| **Add to a chain…** | Builds it after others, on the same branch. See [chains](../building/4-chains.md) |
| **Close it** | Its work is in: nothing more will happen to it |
| **Take the delivery back** | Closes its pull request. The work stays and the Spec waits, stopped |
| **Discard** | Drops the Spec. Its work stays where it is, and it can be restored |
| **Restore** | Brings a discarded Spec back |

A delivered Spec offers **Merge** once GitHub lets its pull request in, and closes as soon as it is merged; when something holds it back, its agent can be asked to put it right. See [merging](../building/3-verification-review-and-delivery.md#merging).

A day after a Spec is closed or discarded, its checkout is taken off the disk; anything not committed is first set aside on a branch. Restoring the Spec and building it again mounts it back. See [checkouts and ports](../building/5-checkouts-and-ports.md).

## Its history

At the end of the panel, **History** lists what changed in the Spec, newest first: who did it, from where, on which of your computers, and what. It starts with the first change made with this version of Specrails.

**See this version** shows what the Spec said then next to what it says now. **Bring it back** makes a new change, yours, and nothing is lost: an Intent goes back whole; a saved Spec only in its criteria, and not while it is being built. How the work went (state, proofs, reviews, rules, delivery) never goes back. **Make a new Intent** starts another one from that version; it is what a closed or discarded Spec offers.

If something was pasted by mistake, **Forget this version** erases what it said, and **Clear the history** erases all of it. An amendment keeps the wording it replaced, and that is part of the Spec, not of its history.

In a [cloud profile](../cloud/2-several-computers.md), a copy that another computer already downloaded and never updates is out of reach: if it held a password, change it.

## Where it is kept

Each Spec is a folder under `~/.specrails/projects/<project>/specs/`, with its Markdown and its evidence. It is not in your repository. See [where your data lives](../settings/4-where-your-data-lives.md).
