# Chains

A chain is several saved Specs, in order, launched at once. They are built one after another on one branch and end in one pull request, with a section for each Spec.

## Make a chain

- **From a plan.** In a mission, the agent can present several Intents in order. **Build the plan** accepts them all and begins with the first one, there with you; the others follow as a chain. **Leave it to build alone** builds them all on a rail, and **Just save it** leaves the chain ready to launch.
- **By hand.** On a saved Spec, choose **Add to a chain…**, then pick a **Chain** or a **New chain** with its name.

Chains show above the [rails](1-live-or-alone.md#rails-list), each as a card: its Specs in order, how many are finished and where it stands (**Saved**, **Working**, **Waiting for its checks**, **Needs your answer**, **A Spec stopped**, **Held** or **Done**). Each Spec shows its place, such as **2/3**, and the one waiting says **Waits for #12**. A Spec on a rail shows in its row what the rails list shows (how its rail stands, the supervisor's last line, time and spend), and is not listed again below.

On the card you can **Rename** it, **Move up** or **Move down** a Spec, **Take out of the chain** a Spec, or **Dissolve** the chain: its Specs stay as they are, each on its own.

## Launch it

**Build the plan…** opens one sheet with who builds its Specs and the rules for every Spec that has not started yet. **Who builds its Specs** starts from the agent of the mission that planned the chain (its provider, model and effort), or the project's for a chain made by hand; change it as you would a mission's. There is no limit for the whole chain: each Spec has its own. Then:

- Each Spec is built alone by a new agent that receives only that Spec, in its own conversation.
- The next one starts when the one before it is delivered and its checks pass (or it has none). It does not wait for you to merge.
- All of them share the same checkout and branch, so nothing is reinstalled between them. Anything a Spec left uncommitted is set aside on a branch of its own before the next one starts.
- Each Spec passes its own gate: its proofs, a verification of everything, and a review of what it changed.
- One computer builds the whole chain. For a project in a cloud profile, you [choose which](../cloud/3-ask-another-computer.md#where).

A chain keeps its order. Starting its first Spec by itself, live or on a rail, sets the chain going too: the next Specs follow on the same branch. A later Spec says which one it comes after instead of offering to start, and once the chain runs it starts each Spec itself.

## When something gets in the way

- **A Spec stops**: the ones behind it wait; a chain never skips one. Take it up or relaunch it; once it is delivered, the chain goes on by itself. Discard it and its work is set aside on its own branch; the chain goes on from where it was.
- **Needs your answer**: the next Spec is still an Intent, because you said yes to the plan before answering what it asks. Answer on its card and the chain goes on.
- **A Spec waits** for something that comes back, such as the connection: the chain says **Paused** and [why](1-live-or-alone.md#waits), and goes on with it by itself.
- **Hold** stops new Specs from starting. The one already at work goes on. **Launch again** resumes the chain.
- Writing in the conversation of the Spec being built takes it live, as always; the chain waits for it.

## Merge it

The mission where the plan was defined tells how it goes, and when it has finished: above the message box, with what is left to merge. The [inbox](../getting-started/7-the-inbox.md) says it too, once.

Once every Spec has finished, the card offers **Merge** for the pull request they share, or for their branch where there is no remote, and so does the panel of each of its Specs: see [merging](3-verification-review-and-delivery.md#merging). Until then, a delivered Spec of the chain says it is merged with its chain. Once it is in, all its Specs close.

If the chain's pull request is closed without being merged, the chain stops (**Stopped · Pull request closed**): **Launch the chain again** builds its Specs again, in order, to a new pull request, and **Discard the chain** gives it up and moves it to **Archived**.
