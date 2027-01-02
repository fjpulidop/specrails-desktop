# The mobile companion {#mobile-companion}

Specrails Companion is the phone and tablet app for your Specrails Desktop. From it you follow and steer missions, define and save Specs, build them live or launch them on a rail, answer what needs you and watch your spend. It is a remote for your own Desktop: the work still runs on your computer.

This page is about pairing it with a computer. You can also [sign in through the cloud](../cloud/4-phone-and-notices.md): there is nothing to pair, it reads your projects with every computer off, and it tells you what needs you even with the app closed.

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

You can pair one phone with several Desktops, such as a work Mac and a home Mac. **Settings ▸ Paired Desktops** in the app lists them: tap one to switch to it.

## Find your way around

- **The menu.** Tap the round button at the top left, or swipe right on the first screen. It holds **Needs you**, your **Projects**, your **Recents** missions and **See all**. At the bottom are **Settings**, **Search** and **New mission**.
- **Search.** **Search** in the menu finds missions (titles and messages), Specs, files and projects, grouped by kind.
- **Back and Forward.** Swipe right to go back and left to go forward, like in a browser. The screen you are going to shows underneath as you swipe.
- **Home.** **What shall we work on?** Pick a project and a model under it, describe the mission and send. Above it, the **Needs you** card lists what waits for you.

## What you can do from the phone

### Missions

In a mission you can:

- watch the reply as the agent writes it, and what it is doing meanwhile: above the message box, the first button is the mission's Spec (where it stands and what is left), and others open its plan and its agents;
- send a message while it works: it waits under **Queued for the next turn**, where you can edit it, **Steer now** or remove it. Without a connection it goes out on its own when the connection is back;
- attach a photo or a file with **+**;
- see the apps the agent started, with the address to open them on your network.

Under each agent reply you have **Copy** and **Branch from here**. A branch is a new mission with the conversation up to that point. The mission's **…** menu has **Branch into a new mission**, **Rename**, **Add to favorites**, **Archive** and **Move to trash** (with **Undo**). Favorites are the same ones Desktop shows.

### A Spec

The Spec screen opens from its button in the chat, from the board or from the rails. It does what the Spec panel does on Desktop:

- **While it is an Intent**: read it, answer what is yours to decide, change what you want and say yes once: **Build it now**, **Leave it to build alone** or **Just save it**. Text that contains a path of your computer cannot be edited on the phone: change it on Desktop.
- **Saved**: build it now, or leave it to build alone with its limit.
- **Being built**: each criterion with its proof, what is left before delivery, the last verification, the review, decisions, rules and what the supervisor did. Each thing that waits for you is a card with its decision.
- **Delivered**: whether GitHub lets its pull request in now, held at the foot of the screen while the Spec scrolls, with **Merge**; when its agent can put it right, **Resolve conflicts**, **Fix the checks** or **Bring up to date**. See [merging](../building/3-verification-review-and-delivery.md#merging).

The rules of **The machine** and **What only a person has** are shown on the phone but changed on Desktop.

### Board, rails and chains

The bar at the bottom of a mission switches between the chat, **Board** and **Analytics**. On **Board**, each card shows the state of its Spec. **Rails** lists the Specs the agent builds alone, with time and spend against their limit, and what the paused ones wait for. Chains show above them: launch one with who builds its Specs and a limit for all of them, **Hold** it, **Launch again** and, once it has finished, **Merge** it. Ordering, renaming and dissolving a chain are done on Desktop.

### Needs you

**Needs you** groups by project everything waiting for you, as the Desktop [inbox](../getting-started/7-the-inbox.md) does. You can snooze a row or mark it as done; Desktop sees the same. When the Specs on your rails wait for you to sign in, the row says to which service and on which computer. You do it there, and they go on by themselves.

### Project options

A project's **…** menu opens its settings, **Code** (the project's files) and **Trash**. **Trash** keeps deleted missions and Specs; **Restore** brings one back. Deleting for good is done on Desktop.

**Analytics** shows AI spend and its trend and tokens, for 7, 30 or 90 days and per provider.

### Tablets

On a wide screen, missions show the list next to the conversation, and two missions side by side. With a keyboard, **⌘↵** sends, **Esc** goes back and **⌘1–3** switch sections.

### Light or dark

**Settings ▸ Appearance ▸ Theme** in the app has **System**, **Light** and **Dark**.

## Permissions

The phone follows the same rules as Desktop's [MCP server](5-mcp-server.md). **Settings ▸ MCP** on Desktop decides what it may do: make changes, spend money on AI work, or take steps that cannot be undone. A switched-off action says so on the phone.

Launching a Spec on a rail, or a chain, shows its limit of time and money first. Writing to an agent spends too, and does not ask. A step that cannot be undone shows exactly what it will do and waits for your **Yes**.

In **Settings ▸ Mobile** on Desktop, you can limit a paired device to some projects. That device keeps Specs, rails and Needs you for those projects. Missions need access to every project.

## Away from your Wi-Fi

A paired phone talks to your computer directly, over an encrypted connection. That way, your missions, Specs and code never pass through a server of ours.

Only pairing with a code and reconnecting use one: the phone and Desktop find each other through a small mailbox at specrails.dev. It carries the connection details (network addresses and device identifiers), which expire after 60 seconds, and nothing about your projects.

On the same Wi-Fi it simply works. Away from home, put both devices on the same private network, for example with **Tailscale**: install it on the computer and on the phone and sign in to the same account.

Without a private network, the phone can still read your projects and ask your computers for things [through the cloud](../cloud/4-phone-and-notices.md).

## Troubleshooting

- **It does not pair or reconnect.** Check that both devices are on the same Wi-Fi or the same private network, and that the network does not isolate devices from each other. Make sure Desktop is running and **Settings ▸ Mobile** shows access on. Then open the pairing screen again for a fresh QR code.
- **It shows Update Specrails Desktop.** Update Desktop on your computer, then check again.
- **An action says it is turned off.** Turn it on in Desktop's **Settings ▸ MCP**.
- **A project is missing.** The device may be limited to some projects in Desktop's **Settings ▸ Mobile**.

## Good to know

- **Notifications while the app is open.** The phone tells you, in any project, when a rail delivers, stops (with the rule that stopped it) or asks to amend a criterion, and when something needs you. Once the app is closed, pairing alone brings none.
- **Notices with the app closed** come [through the cloud](../cloud/4-phone-and-notices.md#notices), if you sign in on the phone and turn them on.
- **Keep Desktop running.** A paired phone talks to a running Desktop. If your computer sleeps or Desktop closes, live updates pause until it is back. [Keep computer awake](../insights/4-background-processes.md) prevents it.
- **Nothing runs on the phone.** Repositories, provider sessions and the agents' work stay on your computer.
