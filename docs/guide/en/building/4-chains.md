# Chains

A chain is several saved Specs, in order, launched at once. They are built one after another on one branch and end in one pull request, with a section for each Spec.

## Make a chain

- **From a plan.** In a mission, the agent can present several Intents in order. Once they are all saved, the plan is ready to launch as a chain.
- **By hand.** On a saved Spec, choose **Add to a chain…**, then pick a **Chain** or a **New chain** with its name.

Chains show above the [rails](1-live-or-alone.md#rails-list), each as a card: its Specs in order, how many are finished and where it stands (**Ready to launch**, **Working**, **Waiting for its checks**, **A Spec stopped**, **Held** or **Done**). Each Spec shows its place, such as **2/3**, and the one waiting says **Waits for #12**.

On the card you can **Rename** it, **Move up** or **Move down** a Spec, **Take out of the chain** a Spec, or **Dissolve** the chain: its Specs stay as they are, each on its own.

## Launch it

**Launch…** opens one sheet with the rules for every Spec that has not started yet. There is no limit for the whole chain: each Spec has its own. Then:

- Each Spec is built alone by a new agent that receives only that Spec, in its own conversation.
- The next one starts when the one before it is delivered and its checks pass (or it has none). It does not wait for you to merge.
- All of them share the same checkout and branch, so nothing is reinstalled between them. Anything a Spec left uncommitted is set aside on a branch of its own before the next one starts.
- Each Spec passes its own gate: its proofs, a verification of everything, and a review of what it changed.

## When something gets in the way

- **A Spec stops**: the ones behind it wait; a chain never skips one. Take it up or relaunch it; once it is delivered, the chain goes on by itself. Discard it and its work is set aside on its own branch; the chain goes on from where it was.
- **Hold** stops new Specs from starting. The one already at work goes on. **Launch again** resumes the chain.
- Writing in the conversation of the Spec being built takes it live, as always; the chain waits for it.

The chain's Specs close by themselves when its pull request is merged.
