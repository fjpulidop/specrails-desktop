# Review and deliver the change

When a run finishes, its work waits for you in a delivery. Look at what changed and how it was checked, then decide what happens to it. Nothing reaches your project or GitHub until you say so.

## Choose what happens to a delivery {#pr-decision}

The delivery card shows one main button for the next step and **Review**, which opens the review packet. The rest is under **More actions**.

| Action | What it does |
| --- | --- |
| **Create PR** | Pushes the branch and opens a draft pull request |
| **Publish** | Opens the draft pull request for your team's review |
| **Integrate locally** | Merges the result into your integration branch on this computer. No GitHub needed; you confirm first |
| **Checkout** | Puts the branch in your project folder so you can try it |
| **Discard** | Closes the delivery and returns its specs to the backlog. You confirm first |

Specrails never merges a pull request: you or your reviewers do it in GitHub.

A run normally opens a new pull request. To add its work to one that is already open, choose **New PR** on the rail before you launch and pick the pull request, or type its number. The run works on that branch and pushes to it. Pull requests from forks cannot be used.

## Read the review packet

**Overview** holds the verdict, the decision buttons and these sections, when they apply:

- **What to look at**: the AI reviewer's short list of risks, code no test covers and checks only a person can do. Start here.
- **Merge preview**: whether the change still merges cleanly.
- **Needs human eyes**: project rules no automatic check can verify.
- **Requirements demonstrated**: how many of the spec's requirements a passing test proves.
- **Derivation**: for a change built in [Intent](6-intent-mode.md), how much of it the spec explains.
- **Worth a look before you accept**: warnings, such as dependencies that did not install, a low reviewer score, code without tests or **Not verified locally**.
- **What you asked for**, **What was done**, **What the agent did** and **How it was checked**. The last one keeps apart what Specrails measured, what the AI reported and what the reviewer scored.

Read **Not a clean delivery** with care: the change passed, but on weaker evidence. A check may have failed and then passed when it ran again, a check may have been dropped by your decision, or the change may have been integrated without verifying it again.

**Changes** shows every changed file, in **Unified** or **Split** layout, with the reviewer's notes under the lines they are about. Select lines and choose **Ask agent for a change** to save the note on the spec for its next run. The **Open in** button opens the file in the editor chosen in **Settings ▸ Code**. Use `j` / `k` to move between files, `n` / `p` between notes and `v` to mark a file as viewed.

To have something changed now, choose **Ask for changes** on the Overview and describe it. The agent continues on the same branch and updates this delivery. **Throw this away** discards it.

## When the base branch has moved

Specrails checks each delivery against its base branch as it is now, without touching your folder. It tells you when the change conflicts with the base, when it collides with another rail's delivery and how many commits the base has moved. This needs Git 2.38 or later.

- **Conflicts.** If the packet offers **Resolve and verify**, an agent resolves the conflict in the delivery's own copy and runs the checks again. The original delivery stays available, and you still decide whether to integrate.
- **The base changed the same files.** **Integrate locally** stops and says the combined result was never verified. Choose **Update and verify** to bring the delivery up to date and check it again, or **Integrate anyway**.

## Integrate locally with uncommitted changes

You do not need a clean folder. Changes that do not touch the delivered files stay where they are. Overlapping changes are saved in a Git stash and put back afterwards. If putting them back conflicts, the integration stays, the stash is kept and the card offers **Restore my changes**.

## Keep the pull request green {#pr-ci}

After you create a pull request from a mission, the conversation offers to watch and fix its CI. Choose **Start**, or use **Fix CI / conflicts** on the delivery later. The **Fix PR CI** loop waits for the checks, fixes the failing ones, resolves conflicts with the base branch, verifies on your computer and pushes to the same pull request until the checks pass.

It never force-pushes, weakens a check, publishes, merges or closes the pull request. If it cannot finish, it stops and says why.

## When a run asks you something {#run-questions}

A run may stop to ask you instead of guessing, in the mission, the inbox, the rail and the run window. It costs nothing while it waits. The usual questions:

- **A check keeps failing**, or passes only sometimes: try another correction, run the checks again or stop.
- **The reviewer still has objections** after the automatic corrections: allow one more round or stop.
- **The change does something nobody asked for** (Intent): keep it as a requirement, revert it or go back to Intent.
- **A check cannot run on this computer**: fix the computer and run it again, or leave that check out. Leaving it out makes the delivery count as weaker evidence.

Pick an option or write your own answer.

## Several repositories

Each repository has its own delivery and its own pull request, and you decide on each one. If one depends on another, deliver in order: going first is refused with **Merge the pull requests it depends on first**. You can still force it with **Ship it anyway**.

## If a delivery is blocked

Read the reason on the card, solve it and use the button it offers, such as **Retry**. Do not delete the run's worktree to make the card disappear: it may hold the only copy of the work.
