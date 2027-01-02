# Verification, review and delivery

A Spec is done when Specrails accepts its delivery, not when the agent says so. Delivering goes through the same gate, live or alone, and stops at the first step that fails, saying exactly what is missing.

1. **Every criterion has its proof**, or a note when it is for you to judge.
2. **A full verification** of the current content passes, with no new failures.
3. **An independent review** against the Spec approves it.
4. **A clean delivery**: Specrails commits the work, pushes the branch and opens a draft pull request.

## Proof of each criterion

For each criterion the agent records how it is shown:

- **A test**: the command that runs it. It must pass when recorded, and again on the final content.
- **Evidence**: a command whose output shows it, or a capture. Specrails keeps the output outside your repository.
- **A note**, for a criterion for you to judge: where to look and what you should see. The delivery lists it for you.

Which test proves which criterion is kept in the Spec, not in your code: your tests carry no Specrails names.

## Verification

Verification runs the project's checks, plus each criterion's proof, on the content as it is. Each failure comes classified, so you can tell what the change broke from what was already broken:

| Class | What it means | Holds the delivery? |
| --- | --- | --- |
| A failure of this change | The change broke it | Yes |
| Already failing before | It fails the same on the starting code | No; it is reported |
| Passed on a second try | It failed, then passed when run again | No; it is reported |
| Could not start on this machine | Something is missing on this computer | Yes; the agent fixes the machine |

Content that has not changed since the last verification is not verified again: the last result stands. **Last verification** in the Spec panel says whether it still describes the content as it is now.

The project's checks are the commands in **Project settings ▸ Verification commands**. With none set, Specrails uses the checks it finds in the repository, and otherwise the ones the agent proposes; the delivery says so. See [your project's checks and rules](../settings/7-existing-projects.md).

## Review

Another agent, which cannot change anything, reads the Spec with its amendments and decisions, the diff and the proof of each criterion. It can start as soon as the work and its tests are written, while whoever built it is still trying it out; what changes after that is read too, and nothing is delivered unless that same content passes its checks. It uses the model the project chooses for reviews; by default, the provider and model of the conversation that builds the Spec.

It answers with findings (`R1`, `R2`…), each tied to a criterion, a constraint, something nobody asked for or a defect, and each marked **Blocks** or **Note**. Two things block: a Spec that is not met, and anything that would hurt whoever uses the result, even if no criterion mentions it (a wrong amount, an order made twice, something lost or shown to somebody else, a dead end, something made up about the real world). It also checks that each proof really shows its criterion, that no amendment lowers what was asked, and what the change touched outside the Spec, such as existing tests it changed or removed.

There is one full review, then up to two review rounds that look only at what changed and at the earlier findings. A note never blocks. Before it delivers, the agent puts right the ones that take a minute, also when it builds alone; the rest go into the pull request, with the reason when it left one as it was. If the reviews run out and a finding still blocks:

- **Live**, you choose: **Deliver with the findings in sight**, or go on working with the agent.
- **Alone**, the rail delivers the draft with the findings listed at the top.

## Delivery

Delivering commits only the work (none of Specrails' own files), pushes the Spec's branch and opens a draft pull request in each repository. Specrails writes the description from the Spec: each criterion with its proof, decisions, amendments, repairs outside the Spec, what was already failing, what passed only on a second try and what is left for you to look at.

- The agent makes up nothing that people will read about the real world. An address, a phone number, a price or a legal text that nobody gave stays empty; the pull request says so at the top, and so does the line beside the **Merge** button. Tell the agent what it is, or write it in yourself and press **It is filled in**.
- A repository with no remote is delivered on its local branch, and the Spec says which.
- In a repository that is not on GitHub the branch is pushed, and that is the delivery: there is no pull request.
- Delivering again after more work adds commits to the same pull request. History is never rewritten.
- When you have seen it and want something else, say so in the conversation. It goes into the Spec first, as a criterion in your words, and is then built, shown to be met and delivered to the same pull request.
- Work done after a live delivery shows **Deliver again** on the Spec. Each delivery opens one more review round that looks at what was put right, so a fixed finding closes instead of going out as open.
- After a delivery built alone, the rail watches the pull request's checks and fixes them, or a conflict with the base branch, within the same limit. When the checks pass, the rail is over.

## Merging {#merging}

Once it is delivered, the Spec panel says whether GitHub lets its pull request in now, and offers **Merge**. The agent never merges: you do, from here or on GitHub.

- **Merge** is on only when every pull request of the Spec can be merged: its checks pass, it merges cleanly and the repository asks for nothing more.
- After you confirm, Specrails merges exactly the commit whose checks passed (if anything was pushed since, GitHub refuses), takes a draft out of draft first, and uses a merge commit where the repository allows one. The branch is kept or deleted as the repository says. The Spec closes at once.
- While it cannot be merged yet, the row says why and reads GitHub again every half minute.
- What its agent can put right, the button asks it to, in the Spec's own mission: **Resolve conflicts** (the base branch moved on), **Fix the checks** (a check fails) or **Bring up to date** (the repository asks for it before merging). The agent brings the base branch in with a merge, never a rebase, puts it right and delivers again to the same pull request; pressing the button is your yes to that delivery. Until the pull request moves, the row says the agent is at it.
- An approval the repository wants, or another of its rules, is for a person: the row says so, with no button.

A repository with no remote has no pull request: **Merge** brings the delivered branch into the one it started from, here, on your computer. It goes in exactly as it was delivered, and nothing is published.

- What you have not committed stays as it is. If you have changes in the same files, or a merge of yours is halfway, nothing is touched and the row says so.
- When something has to be resolved first, the row also has the command to merge it yourself. A branch you merge by hand closes its Spec too, a few minutes later.

A pull request merged on GitHub closes its Spec too, a few minutes later. **Take the delivery back** closes the pull request; the work stays and the Spec waits, stopped, to be taken up again.

A pull request closed on GitHub without being merged stops its Specs a few minutes later (**Pull request closed**): launch them again for a new pull request, or discard them.
