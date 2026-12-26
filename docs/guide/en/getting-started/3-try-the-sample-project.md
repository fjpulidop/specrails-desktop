# Try the sample project

The sample project lets you watch a Spec become a delivered change before you point Specrails at your own code. It is a small tic-tac-toe web game with three ready-made Specs.

## Create it

While you have no projects, **Try it on a sample project** appears in two places: on the Board's welcome screen, and on the **Your projects and missions** card of the guided tour. Choose it. Before anything happens, the dialog says what it creates (a small game in its own Git repository, with three Specs), where (by default `~/Specrails Samples/tic-tac-toe`; you can pick another folder, and an existing folder is never overwritten) and roughly what building one would cost: an estimate in dollars in case your provider bills per use, no extra charge if it sees that you are on a subscription plan, and no API cost with a local engine.

Creating the sample runs nothing and costs nothing. Choose **Create sample project** and you land on the Board.

## Follow the three steps

A small guide card points at the real Board one step at a time. You can dismiss it; the **Sample project** button brings it back.

1. **The Spec.** Each Spec says what to build and how to know it is done.
2. **The rail.** **Build the first Spec** launches it on a rail: one agent builds it alone, proves each acceptance criterion and delivers it. If going on would break one of its [rules](../building/2-rules-and-limits.md), it stops and says which one.
3. **The review.** Nothing is merged on its own. The sample has no remote, so the finished change waits for you on its own branch, and **Merge** on its Spec brings it in. In a project that has one, it waits as a pull request.

If no provider is installed and signed in yet, you get **Watch a recorded run** instead: a clearly labelled replay that runs and charges nothing. Sign in to a provider, then choose **Check again** to build it for real.

## Move on to your own project

The guide ends with **Now add your own project**. **Remove sample** unregisters the sample; its folder stays on disk unless you also choose to delete it, which cannot be undone.

## See the guided tour again

The sample's guide is separate from the guided tour. The tour has one part for Mission, shown on the first launch, and one for the Board, shown the first time you open it. To see both again, choose **Replay tour** in **Docs**, in the command palette (**Cmd/Ctrl+K**) or in **Settings ▸ Appearance**.

Next: [add your project](4-adding-your-first-project.md).
