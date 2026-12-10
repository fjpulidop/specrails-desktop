# Intent: say the problem, not the solution {#intent-mode}

**Intent** is how work starts in Specrails. You describe the problem and the outcome you want; Specrails works out the spec from it and you review it.

## The intent

An intent has six parts, and none of them is the solution:

| Part | What goes in it |
| --- | --- |
| **Problem** | What is wrong today, for whom, and when it hurts |
| **Outcome sought** | What is true once it is solved |
| **How we will know** | Signs you can observe; they become acceptance criteria |
| **Who and what it affects** | People, screens or systems |
| **Constraints** | Limits any solution must respect |
| **Open questions** | What nobody knows yet |

If you name a solution (“add a Redis cache”), the intent keeps what it is for (“the API answers in under 200 ms”). Your solution becomes a constraint if you require it, or an open question if it is only one option.

## Where an intent comes from

- **In a mission.** The agent interviews you and shows an **Intent** card. If your request can be read in two ways, pick one with **Reply with this**. Answer each open question on the card with **Answer here**, then send all the answers together with the button at the bottom. Once agreed, the card reads **Agreed**. To skip this step in a mission, send `#noframe`; `#frame` brings it back.
- **In Add spec.** Describe the problem and press **Write the intent and a spec**.
- **On any spec.** The intent sits above the description; a spec without one offers **Add intent**.

Every agent that works on the spec reads the intent first.

## Explore or Delegate

An agreed intent offers two ways to go on:

- **Explore** builds it together with an agent, and the spec comes from what you built. Use it when the shape is still unclear, or when you need to see it.
- **Delegate** has the agent write the spec for you to review, and a rail builds it with [Implement](../pipeline/1-rails-and-jobs.md). Use it when you already know what you want.

## Start an Intent session

Choose **Explore**, then **Start exploring**. Specrails makes a separate copy of the project on its own branch, where the agent can write code. Your main branch is not touched. A spec labelled **In Intent** appears on the board; click the label to return to the mission.

You can also explore a spec that already exists: choose **Explore with the agent** from its menu. When it is delivered, the spec is rewritten from what was built and its original text is kept as a comment.

## Stay in control while you build

A bar above the message box shows the state of the Intent. Open it to see the branch, the files changed and the real cost so far.

- **View changes** lists every changed file.
- **Pause Intent** stops the agent and keeps everything. **Resume Intent** continues, even after restarting the app.
- **Discard** deletes the copy, its branch and the spec created for it, after you confirm. A spec that existed before goes back to how it was.
- **Write at any time** to interrupt the agent and redirect it.
- **Preview** opens your app when the agent has started it. Ask it to start the app if it has not offered.

If the Intent's copy goes missing, the bar says it needs review. **Close this Intent** leaves Intent and keeps its branch.

A mission has one Intent at a time. Outside Intent, the agent in a mission does not write to your code.

## Work across several repositories

An Intent can change several repositories. The card names them, and the agent can add another when it needs one. Each repository gets its own copy, all on the same branch name, and its own pull request when you hand off. If one depends on another, Specrails records the order in which to merge them.

See [one project, several repositories](../getting-started/6-multiple-repositories.md).

## Hand off {#intent-hand-off}

When you are happy with the result, press **Hand off**. It is available once at least one file has changed. The card **Turn this Intent into a reviewed PR** opens with a rail, engine and model already chosen; **Change how** lets you pick others. Press **Launch**, or **Not yet** to go back.

The rail then:

1. Writes the spec from what you built.
2. Runs the project's checks.
3. Reviews the change, and corrects what the checks or the reviewer reported.
4. Files the finished spec and prepares the delivery.

The result appears in the mission as a delivery to [review](3-review-and-delivery.md). With several repositories there is one hand-off and one pull request for each.

If it stops before delivery, your work is safe. Use **Back to Intent** to continue with the agent, which receives what went wrong, or **Relaunch** to try again. The run may also [ask you something](3-review-and-delivery.md#run-questions), for example whether to keep a change nobody requested.

## Checks before the review {#checks}

The change goes to the reviewer only after the checks pass. Specrails runs the commands in **Project settings ▸ Verification commands** or, if there are none, the checks it finds in the repository, plus the ones the change itself proposes.

If a check cannot run on this computer (a tool is missing, or a private registry refuses access), the run stops or asks you what to do. If your CI runs that check, open **Change how** before launching and turn on **Leave verification to CI if a check can't run here**. The run then continues, the packet and the pull request say it was **Not verified locally**, and you should check CI before merging. Checks that can run still have to pass.

## Jira

An intent is never sent to Jira, and nothing reaches Jira while you explore. In a project connected to [Jira](../integrations/3-jira-integration.md), the issue is created when the delivery reaches review.

## If you cannot start

If **Start exploring** is disabled, the card says what is missing. Update Specrails Core in **Settings ▸ Updates** if it asks for a newer one.
