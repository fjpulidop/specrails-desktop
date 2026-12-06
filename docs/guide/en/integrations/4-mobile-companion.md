# The mobile companion {#mobile-companion}

Specrails Companion is the phone and tablet app for your Specrails Desktop. It is not only a window onto your rails. From it you can review a delivery and decide it, answer what needs you, follow a mission as the agent writes, and start the next piece of work.

## Pairing your phone

Pairing uses two QR codes, so you never type anything:

1. On Desktop, open **Settings ▸ Mobile**, turn access on and choose **Pair web companion**. A QR code appears.
2. In the Companion app, choose **Connect to Desktop** and scan it.
3. The phone shows a second QR code. Hold it up to your Mac's camera, and Desktop confirms the pairing.

You can pair one phone with several Desktops, such as a work Mac and a home Mac. In the app, **Settings ▸ Paired Desktops** lists them, and the title on Home switches between them.

## What you can do from the phone

- **Today.** The top of Home shows what needs you, what is running, what landed today and today's spend. Open it to see each provider's usage limits and your budget caps; you can set a cap from there.
- **Inbox.** From a row you can:
  - answer an agent's question;
  - resume a paused run, also one past its cost cap;
  - retry a failed run;
  - create a draft pull request;
  - approve or reject.

  You can also snooze a row or mark it done; Desktop and the MCP see the same. **See options** lists everything Desktop offers for a row that the phone can run.
- **Deliveries.** A delivery's review shows:
  - what changed and how it was checked;
  - what to look at;
  - the merge preview and CI;
  - every changed file's diff.

  You can then create the pull request, merge, request changes with a note, fix CI or discard. A step that cannot be undone shows exactly what it will do and waits for your **Yes**.
- **Missions.** Your missions from every project, with search and favorites. In a mission you can:
  - watch the reply as the agent writes it;
  - queue a message or steer the running work;
  - attach a photo, screenshot or file;
  - decide its cards: create the spec, assign it, build it in Intent or on a rail, or fix the PR's CI;
  - continue after a usage limit;
  - pause or hand off its Intent.

  You can also rename a mission, archive it, move it to the trash (with Undo) or mark it as a favorite. Favorites are the same ones Desktop shows.
- **Board and rails.**
  - Specs: create them (quick, explore or written), edit their title or description, attach a photo, and move them.
  - Rails: launch them with Desktop's cost forecast, and follow their logs live.
  - A failed run explains why it stopped.
- **Tablets.** On a wide screen:
  - Missions show the list next to the conversation, and two missions side by side.
  - Deliveries show the files next to the open diff.
  - The board can show one column per status.

  With a keyboard, **⌘↵** sends, **Esc** goes back and **⌘1–3** switch sections.

## Permissions

The phone follows the same switches as the MCP. **Settings ▸ MCP** decides what it may do: write, spend money, or take steps that cannot be undone.

In **Settings ▸ Mobile**, you can limit each paired device to some projects. Missions and decisions need every project.

## Away from your Wi-Fi

The phone talks to your Mac directly; nothing goes through a cloud service. On the same Wi-Fi it simply works.

Away from home, put both devices on the same private network with a VPN such as **Tailscale**: install it on the Mac and on the phone and sign in to the same account. The Companion then reaches your Mac as if it were at home.

If pairing or reconnecting does not work:

- Check that both devices are on the same Wi-Fi or the same Tailscale network, and that the network does not isolate devices from each other.
- Make sure Desktop is running and **Settings ▸ Mobile** shows access on.
- Open the pairing screen again to get a fresh QR code.

## Good to know

- **Local notifications.** While the app is open, the phone tells you when a rail or loop finishes and when something needs you. It receives nothing while it is closed: nothing leaves your network.
- **Keep the desktop awake.** The companion talks to a running Desktop. If your Mac sleeps or the app closes, live updates pause until it is back.
