# Your phone through the cloud {#cloud-phone}

With your projects in a [cloud profile](1-profiles.md), Specrails Companion reads them with every computer off, and tells you when an agent needs you even with the app closed. You sign in: there is nothing to pair, and no Wi-Fi to share.

## Sign in {#sign-in}

1. On your phone, open [companion.specrails.dev](https://companion.specrails.dev).
2. **On an iPhone or iPad, add it to the Home Screen first**: tap Share, choose **Add to Home Screen** and go on from the new icon. A browser tab forgets what it keeps after a week without a visit, and it gets no notices.
3. Choose **Sign in with GitHub**, with the account your computers use. The phone shows some letters for each of your computers.
4. On a computer, open **Settings ▸ Profiles**. Under **A phone wants to come in**, choose **Let it in…**. It shows letters too.
5. If they are the same, choose **They are the same** on the phone, and then **They are the same: let it in** on the computer. If they are not, do not go on: someone could be getting in the middle.
6. Leave Specrails open on that computer until your projects appear on the phone.

From then on the phone can read every project and every mission of all your profiles.

## What you can do from it

You read your projects with their Specs, chains and missions, what waits for you in them and what has been spent, as your computers last left it. If the connection goes while the app is open, you go on seeing the last copy, and when it is from. Opened without a connection, it shows nothing until there is one.

The phone can also ask a computer to do something, if you allow it on that computer. Turn on **Let it ask this computer for things** as you let the phone in or, later, turn on its switch under **Orders from your computers and phones**. It can ask for [the same things as another computer](3-ask-another-computer.md#what-you-can-ask), and if that computer is off, what you ask waits for it for up to an hour. A launch stops if that computer has not accepted the project's commands yet: accept them there. **What you asked for**, in the app's settings, says how each one went.

While a computer that accepts orders from this phone is on, you can also write or edit a Spec, start a mission and choose [on which computer](2-several-computers.md#continue-here) it goes on. Letting in or removing a computer and deleting the account are done on a computer. You can also [pair the phone with one](../integrations/4-mobile-companion.md) and work with it directly.

While the app is open and such a computer is on, the two find each other through the cloud and then talk directly, over an encrypted connection. What you ask is answered at once, you see the agent as it writes, and the app says **Live now**. If your networks do not allow it, or the connection goes, everything goes on through the cloud, a little slower. To find each other, each one asks a public Cloudflare server which internet address it has: nothing of yours goes through that server.

## Turn on notices {#notices}

In the app, go to **Settings ▸ Cloud ▸ Notices** and choose **Turn on notices**. Your phone asks you to allow them.

| Notice | When it comes |
| --- | --- |
| **An agent is waiting for you** | It asks you to choose, asks you something before the next Spec of a plan, wants to change a criterion, has work ready and waits for your go-ahead, or needs something only you can do |
| **Your agent has answered** | The agent you wrote to from this phone has finished its answer |
| **A Spec has stopped** | A rule or a failure stopped it. Not when you stop it yourself |
| **A Spec is ready**, **A chain is ready** | It was built alone, it is delivered and its checks pass, or it has none. A chain tells you once, at the end |
| **A Spec ended without passing its checks** | It is delivered, but its limit ran out, or Specrails kept failing, and its checks fail |
| **A Spec reached its limit after delivering** | It is delivered, but its limit ran out, or Specrails kept failing, before it was known whether its checks pass. If they were still running, another notice says how they end |
| **A computer was removed** | You removed one of your computers. Open the app: until then, that computer could still send notices to this phone |

Tap a notice to go to its mission, its Spec or its chain. If the computer that has it accepts orders from this phone, you can decide there; if not, you can only read it. More than three at once come as one, which opens **Needs you**.

What needs nothing from you is there too. Under **What happened**, that screen keeps for a day the Specs and chains your agents have finished on their own, and their answers to what you wrote from this phone, even with the notices turned off.

If the app was open in the background, an iPhone may only bring it to the front, as you left it. Then the app itself tells you what you have not seen yet. Once it has, the notices leave the phone's screen.

On the screen where you turn them on:

- **What they say.** At first they come **Without names**: they do not say which project or Spec it is, because the phone shows them with the screen locked. **With names**, they do.
- **Who sends them.** Turn off the ones you do not want to hear from.
- **Send me a test** checks that they arrive.

## When no notice comes {#no-notices}

- **Your computers send them.** One that is off or asleep, has Specrails closed or cannot reach Specrails Cloud sends nothing.
- **You have not compared letters with that computer.** Letting the phone in does it with one. For another to send notices, or to accept orders, choose **Compare letters…** in **Settings ▸ Profiles** there.
- **They are turned off there.** On that computer, **Send notices to this phone** has to be on, in **Settings ▸ Profiles**.
- **Some projects send none**: those in **Local**, and the ones you turned off in **Settings ▸ Notifications** on that computer.
- **It is from before.** What was already waiting when you turned them on, what happened more than six hours ago and what has waited for more than a day are not told.
- **You have the app open in front of you.** It tells you what is new itself. Right after you put the phone away, a notice may take a little over a minute.
- **You answered first.** What can be answered at the computer waits a minute before the phone is told.
- **A question in the agent's own words**, with no options to choose from, is only told if you had written to it from this phone.
- **You have not opened the app for a while.** After about six weeks they stop. The screen says until which day they come.
- **An older iPhone.** They need iOS 16.4 or later.

## Good to know

- **Signing in has one address**, companion.specrails.dev. The app at specrails.dev/companion-app is for pairing.
- **Both ways work together.** You can also pair this phone with a computer. The app shows one at a time, the direct connection first. To see the cloud's copy, choose **Read from the cloud** in **Settings ▸ Cloud**.
- **When the keys of a profile change**, the app shows nothing of it until one of your computers, with Specrails open, has prepared it again.
- **Signing out**, in the app's settings, erases from the phone everything that came from the cloud. Your projects stay where they were.
- **If you lose the phone, [remove it](5-keys-and-account.md#remove).** Whoever has it unlocked can read your projects, and ask things of the computers that accept its orders.
