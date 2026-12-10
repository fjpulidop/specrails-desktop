# Try the sample project

The sample project lets you watch a spec become a reviewed change before you point Specrails at your own code. It is a small tic-tac-toe web game with three ready-made specs, and it ends at a real review packet.

## Create it

While you have no projects, **Try it on a sample project** appears in two places: on the Board's welcome screen, and on the **Your projects and missions** card of the guided tour. Choose it. Before anything happens, the dialog says what it creates (a small game in its own Git repository, with three specs), where (by default `~/Specrails Samples/tic-tac-toe`; you can pick another folder, and an existing folder is never overwritten) and what a run would roughly cost. A dollar range appears only when your provider bills per use; on a subscription plan it says there is no extra charge, and a local engine has no API cost.

Creating the sample runs nothing and costs nothing. Choose **Create sample project** and you land on the Board.

## Follow the three steps

A small guide card points at the real Board one step at a time. You can dismiss it; the **Sample project** pill brings it back.

1. **The spec.** Each spec says what to build and how to know it is done.
2. **The rail.** **Run the first spec** launches it with the Implement loop: it writes the change, tests it and stops for you. It uses the cheapest available model and a per-run limit that pauses and asks before passing $1. If you have a local engine, you can run it there instead.
3. **The review.** Nothing is merged on its own. The review packet shows what changed and lets you accept or discard it.

If no provider is installed and signed in yet, you get **Watch a recorded run** instead: a clearly labelled replay that runs and charges nothing. Sign in to a provider, then choose **Check again** to switch to a real run.

## Move on to your own project

The guide ends with **Now add your own project**. **Remove sample** unregisters the sample; its folder stays on disk unless you also choose to delete it, which cannot be undone.

## See the guided tour again

The sample's guide is separate from the guided tour. The tour has one part for Mission, shown on the first launch, and one for the Board, shown the first time you open it. To see both again, choose **Replay tour** in **Docs**, in the command palette (**Cmd/Ctrl+K**) or in **Settings ▸ Appearance**.

Next: [add your project](4-adding-your-first-project.md).
