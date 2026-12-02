<!-- guide-revision: mission-first-v1 -->

# Review a delivery in the app {#review-a-delivery}

A delivery that is ready for review has two views: **Overview** (the verdict, the evidence and the decision buttons) and **Changes** (what the delivery actually changed). Open the review from the delivery's **Review** button, then choose **Changes**.

## Read the changes

The file list on the left shows every changed file with its status (added, modified, deleted, renamed), its `+` and `−` line counts and a tick once you mark it viewed. The diff on the right loads one file at a time, so a large change stays fast. Switch between **Unified** and **Split** layouts; Specrails remembers your choice. A very large file shows its first lines with **Load full file diff**; a binary file is listed as binary.

The changes are measured from the point where the delivery branched off its base branch, so work that landed on the base afterwards does not appear. When a delivery has no combined branch yet you can pick which spec's branch to read. A delivery from an Intent that worked in several repositories shows the changes of every repository, measured from the commit the Intent started from.

## Reviewer notes on the code

The reviewer's findings, the risks it flagged and any review comments the run was launched to resolve appear under the line they are about. Notes that name no file or line are listed above the file list, so nothing is hidden. Older deliveries, and reviewers that did not name a place, show their findings in that list.

## Ask the agent to change something

Select lines by clicking their numbers (Shift-click extends the range), then choose **Ask agent for a change** and describe the change. Specrails saves it as review feedback on the spec, with the file, the line range and the selected code, and shows a message with a link to the spec. The next run on that spec is briefed with it. To start the run now, use **Ask for changes** on the Overview. There are no comment threads between people here; discuss with your team on GitHub.

## Open in your editor

**Open in editor** opens the file, at the selected line, in VS Code, Cursor or a JetBrains IDE. Choose the editor in **Settings → Code → Editor**. The file opens from your own checkout of the project, where the review branch may not be checked out.

## See conflicts before you merge {#merge-preview}

Each delivery waiting for you is checked against its base branch **as it is now** (the last fetched `origin/<base>`), without touching your checkout: Git merges the two in memory and nothing is written to your repository. The rail card, the review packet and the live board then say:

- **Conflicts with main in …**: the change no longer merges cleanly; the files are listed. It shows the warning look.
- **Collides with Rail N in …**: another delivery waiting on the same base changes the same lines, so whichever merges second will conflict.
- **main moved N commits since this branch was cut**: the base advanced; consider updating the branch before you decide.
- **Already in main**: the change landed already (for example after a squash merge).

On the live board the result is a short chip (**2 conflicts**, **Overlaps 1 run**, **Base moved**) whose full sentence shows on hover or focus. The preview refreshes when a delivery changes state or a run ends. When Specrails merges several results back itself, it merges the ones that apply cleanly first. Git 2.38 or later is needed; with an older Git the preview says it is unavailable.

## Worth a look before you accept {#watch-outs}

The review packet's **Worth a look before you accept** block lists what deserves your attention. Dependencies that could not be installed (for example a private registry that answered 401) come first, because the checks that need them did not run. When verification was left to CI, the packet warns *Not verified locally: a check could not run here and verification was left to CI. Check the pull request's CI before merging.* In a delivery that spans several repositories, the counts of test files cover every repository.

## Choose what happens to a delivery {#pr-decision}

A finished run asks you one thing: what to do with its result. The card shows one main button for the next step (create the PR, publish it or verify it) and, next to it, **Review**, which opens the plain-language review packet. Everything else sits behind **More actions**:

- **Checkout** puts the branch in your project folder so you can try it.
- **Integrate locally** merges the result into your base branch on this computer. It needs no GitHub, and you confirm first.
- **Discard** drops the result and its branch. You confirm first.

If an action fails, the notice names what could not be done and offers **Retry**.

When a delivery has one pull request per repository and some depend on others, merging or publishing a repository before the ones it depends on is refused with **Merge the pull requests it depends on first**. You can still force it after confirming, with **Ship it anyway**.

## Let Specrails keep the PR green {#pr-ci}

After you create a PR from a mission, the conversation offers **Watch and fix the CI of PR #N**. It is optional and never starts by itself. Choose **Start** and Specrails waits for the PR's checks, fixes the failing ones, resolves conflicts with the base branch by merging it, checks the result on your computer and pushes the fix to the same PR, until the checks are green. You can follow it in the run strip ("Waiting for CI", "Fixing the failing checks", "Pushing the fix to the PR").

It never force-pushes, never rewrites the branch, never weakens a check, and never publishes, merges or closes the PR: those decisions stay yours. If it cannot finish (the checks keep failing, a required check never reports, it needs a secret only you can provide), it stops and says why. **Not now** hides the offer for this delivery. You can start it later with **Fix CI** in **More actions** on the PR card or on the rail.

## Keyboard

| Key | Action |
| --- | --- |
| `j` / `k` | Next / previous changed file |
| `n` / `p` | Next / previous reviewer note |
| `v` | Mark the file viewed |

The keys are ignored while you type in a field. Marking a file viewed is private to you; if the file changes in a later revision it shows **Changed since you viewed it** and counts as unviewed again.
