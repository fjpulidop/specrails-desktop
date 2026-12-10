# Keep Specrails up to date {#updates}

**Settings ▸ Updates** keeps two things current: the Specrails Desktop app and Specrails Core, the engine built into it. You never install Core separately.

## Choose a channel

**Latest** (the default) receives every release as soon as it ships. **Stable** receives only releases that spent at least a week on Latest with green CI and were then promoted. The channel applies to Desktop and Core; switching from Latest to Stable never downgrades you, you stay on your version until Stable catches up. Every update is signed and verified before it installs.

## Update the app

Desktop checks at launch and every few hours. When an update is ready, an **Update** button appears in the status bar once the app has been idle for a moment, never over an open window. Open it to download, install and restart, or dismiss that version. **Check for updates** in Settings does the same on demand.

If missions or runs are still working, the update card says so and offers **Install when nothing is running** (it waits and restarts by itself) or **Restart now** (interrupted work is offered back after the restart).

## Update Specrails Core

The **Specrails Core** card shows the installed version and where it comes from. Core never updates on its own: choose **Check for updates**, then **Update**. The new version applies to all your projects without restarting the app; runs that already started keep the Core version that created them. If an update was interrupted, the card offers **Finish updating**.

## Pick up where you left off

After a restart for an update, a normal quit while work was running or an unexpected stop, the next launch shows **Pick up where you left off**: the missions that were mid-turn and the runs that were paused, each with a checkbox. Nothing resumes on its own. **Not now** dismisses the list; paused runs stay in the inbox.
