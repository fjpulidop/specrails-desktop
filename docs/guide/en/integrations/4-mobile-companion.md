# The mobile companion {#mobile-companion}

Specrails Companion is the phone and tablet app for your Specrails Desktop. From it you decide deliveries, answer what needs you, follow and steer missions as the agent writes, recover runs and start the next piece of work. It is a remote for your own Desktop: the work still runs on your computer.

## Before you start

- **Use the latest Specrails Desktop.** The app needs a recent Desktop. With an older one it shows **Update Specrails Desktop**: update Desktop (**Settings ▸ Updates**), then check again.
- **Open the app.** On your phone, go to specrails.dev/companion-app and add it to your Home Screen.
- **Just looking?** Open the demo. It has sample data and every screen, but its actions only answer that the demo is for looking.

## Pair your phone

Pairing uses two QR codes, so you never type anything:

1. On Desktop, choose **Companion** in the title bar (it opens **Settings ▸ Mobile**). **Turn on** mobile access and choose **Pair web companion**. A QR code appears.
2. In the app on your phone, choose **Connect to Desktop** and scan it. The phone then shows a QR code of its own.
3. On Desktop, press **Scan phone's code** and hold the phone up to your computer's camera. Desktop says **✓ Paired**.

If a camera does not work, pair with a code instead. On Desktop choose **Pair with a code instead**: an 8-character code appears, valid for three minutes and only once. On the phone choose **Pair with a code** and type it. Both screens then show the same 4-digit number: check that they match and press **Pair** on Desktop. If the number on Desktop is not the one your phone shows, press **Decline**. On Windows, allow Specrails on private networks if the firewall asks.

You can pair one phone with several Desktops, such as a work Mac and a home Mac. **Settings ▸ Paired Desktops** in the app lists them, and the title on Home switches between them.

## Find your way around

- **The menu.** Tap the round button at the top left, or swipe right on the first screen. It holds **Needs you**, your **Projects**, your **Recents** missions and **See all**. At the bottom are **Settings**, **Search** and **New mission**.
- **Search.** **Search** in the menu finds missions (titles and messages), specs, runs, files and projects, grouped by kind.
- **Back and Forward.** Swipe right to go back and left to go forward, like in a browser. The screen you are going to shows underneath as you swipe.
- **Home.** **What shall we work on?** Pick a project and a model under it, describe the mission and send. Above it, the **Needs you** card lists decisions waiting for you: agent questions and reviews that are ready.

## What you can do from the phone

### Home

**After a Desktop restart.** If Desktop restarted while work was running, a card says what was interrupted. **Resume missions** shows the cost first; **Dismiss** leaves them as they are. An interrupted run opens on its own screen.

### Missions

In a mission you can:

- watch the reply as the agent writes it, and what it is doing meanwhile: above the message box, one pill says its current step, and others open its plan and its agents when it has them;
- send a message while it works: it waits under **Queued for the next turn**, where you can edit it, **Steer now** or remove it. Without a connection it goes out on its own when the connection is back;
- attach a photo or a file with **+**;
- decide its cards: create the spec, assign it, build it in Intent or on a rail, fix the PR's CI, start a failed run again, or decide the delivery right there (merge, publish the pull request, request changes or discard);
- see the apps the agent started, with the address to open them on your network;
- continue after a usage limit, or pause or hand off its Intent.

Under each agent reply you have **Copy** and **Branch from here**. A branch is a new mission with the conversation up to that point. It opens at once, and a line **Created from** where the copied history ends links back to the original. The mission's **…** menu has **Branch into a new mission**, **Rename**, **Add to favorites**, **Archive** and **Move to trash** (with **Undo**). Favorites are the same ones Desktop shows.

### Board and rails

The bar at the bottom of a mission switches between the chat, **Board** and **Analytics**. **Board** has two tabs, **Specs** and **Rails**.

- **Specs.** Create specs (quick, explore or written), edit them, attach a photo, move them to a rail or delete them. A spec shows its full text and acceptance criteria.
- **Notes for the next launch.** On a spec, **Add a note** tells the agent what to change the next time that spec runs. You can set a note aside and **Use again** later.
- **Rails.** Each rail shows its loop, engine and specs, with **Launch** and Cancel. When two or more are ready, **Launch all rails** starts them together. Desktop's cost forecast comes first.

### Runs

A run opens with its outcome: where it stopped and why. Under it are Desktop's own ways to recover, and the recommended one comes first with what it will do. For example:

- **Continue** picks up from the failed step with the same spec.
- **Continue with an instruction** does the same, with your words for the agent.
- **Continue to review** sends the work to review now.
- **Start over** runs it again from the beginning.
- When the provider hit its usage limit, you can continue with another provider.

While a run is live, **Tell the agent** sends it a note. It reads it at its next turn, without stopping the run. You can also pause and resume. Below are the cost, duration, model and steps, with a **Summary** and the full **Log**.

### Needs you and deliveries

- **Needs you** groups by project everything waiting for you. From a row you can answer a question, review changes, create a draft pull request, approve or reject. You can snooze a row or mark it as done; Desktop sees the same. **See options** lists everything Desktop offers for that row.
- **A delivery's review** shows what changed, how it was checked, what to look at, the merge preview, CI and every changed file's diff. Then you create the pull request, merge, request changes with a note, fix CI or discard.

### Project options

A project's **…** menu opens **Deliveries**, **Jobs** (its run history), its settings, **Code** (the project's files) and **Trash**. **Trash** keeps deleted missions and specs; **Restore** brings one back. Deleting for good is done on Desktop. From the same menu you can pause or resume the project's queue.

**Analytics** shows AI spend and its trend, runs, tokens, the average per run and the failure rate, for 7, 30 or 90 days and per provider.

### Tablets

On a wide screen, missions show the list next to the conversation, and two missions side by side. Deliveries show the files next to the open diff. With a keyboard, **⌘↵** sends, **Esc** goes back and **⌘1–3** switch sections.

### Light or dark

**Settings ▸ Appearance ▸ Theme** in the app has **System**, **Light** and **Dark**.

## Permissions

The phone follows the same rules as Desktop's [MCP server](5-mcp-server.md). **Settings ▸ MCP** on Desktop decides what it may do: make changes, spend money on AI runs, or take steps that cannot be undone. A switched-off action says so on the phone.

A step that spends money shows its cost first. A step that cannot be undone shows exactly what it will do and waits for your **Yes**.

In **Settings ▸ Mobile** on Desktop, you can limit a paired device to some projects. That device keeps specs, rails, runs, Needs you and deliveries for those projects. Missions need access to every project.

## Away from your Wi-Fi

The phone talks to your computer directly, over an encrypted connection. Your missions, specs and code never pass through a server of ours.

Only reconnecting uses one: when the app opens again, the phone and Desktop find each other through a small mailbox at specrails.dev. It carries the connection details (network addresses and device identifiers), which expire after 60 seconds, and nothing about your projects.

On the same Wi-Fi it simply works. Away from home, put both devices on the same private network, for example with **Tailscale**: install it on the computer and on the phone and sign in to the same account.

## Troubleshooting

- **It does not pair or reconnect.** Check that both devices are on the same Wi-Fi or the same private network, and that the network does not isolate devices from each other. Make sure Desktop is running and **Settings ▸ Mobile** shows access on. Then open the pairing screen again for a fresh QR code.
- **It shows Update Specrails Desktop.** Update Desktop on your computer, then check again.
- **An action says it is turned off.** Turn it on in Desktop's **Settings ▸ MCP**.
- **A project is missing.** The device may be limited to some projects in Desktop's **Settings ▸ Mobile**.

## Good to know

- **Local notifications only.** While the app is open, the phone tells you when a rail or loop finishes and when something needs you. While it is closed it receives nothing.
- **Keep Desktop running.** The app talks to a running Desktop. If your computer sleeps or Desktop closes, live updates pause until it is back. [Keep computer awake](../insights/4-background-processes.md) prevents it.
- **Nothing runs on the phone.** Repositories, provider sessions and runs stay on your computer.
