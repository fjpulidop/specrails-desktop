# Scheduled

Leave your Specs ready and they start by themselves at the time you choose, on this computer, even if you are not there. In the morning you see what was delivered and what waits for you.

**Scheduled** is in the sidebar, under **Workspace**. It says when the next Specs start, and shows a dot when one of them needs you. You also have it in Companion, on your phone.

## Schedule them {#schedule}

Choose **Schedule**, or select several Specs on the Board and choose **Schedule…**. The dialog asks for:

- **Where**: this computer or [another one of yours](#another-computer), if you have one in Specrails Cloud.
- **Which Specs**: the ones that can be launched now and have no time yet. **See why** tells you what the others lack. A Spec of a [chain](4-chains.md) brings the rest of its chain, in order.
- **When**: tonight, tomorrow or another day, and the time.
- **Nothing starts after**: the time limit. A Spec that is halfway finishes. For a night it is 7:00 unless you change it.
- **Leave free of my plan**: how much of your subscription plan stays for you, 20% unless you change it. When less than that is left, the agents stop with their work saved, and go on by themselves when the plan renews, if the time limit has not come. What you use outside Specrails counts too, because it is the same plan. With **Nothing**, they can use all of it.
- **Add a limit in dollars too**: the most that all of them may spend together. If you pay per use, it is the limit you see first. When they reach it, they pause until you raise it. It can go a little over, because what an agent spends is only known when its turn ends. On a subscription plan, it is what the work would cost per use, not money you are [charged](../insights/1-spend-and-limits.md). Each Spec also keeps its own [limit](2-rules-and-limits.md).
- **Agent** and **Each one**, under **Change**: the same agent for all of them, and the most that each may work or spend. If you leave them as they are, the agent of each mission builds them with the rules of each Spec.

Before you accept, one sentence tells you how many start, when, how many at once and until when, and how much of your plan is left now.

To schedule a single Spec, choose **Leave it to build alone…** and, instead of **Now**, tonight or **Another time…**. On an Intent, it is under **When and limits…**.

## Before they start

Each Spec says **Ready** or **Needs you**, with what it lacks and a button to fix it: an agent that is signed out, commands written on another computer that you have not accepted, a folder that is not where it was. Until you fix it, that Spec does not start. The others do.

You get a notice half an hour before only if something is still missing. For a list that starts after midnight, it comes at 23:00. If another list has already started that night, it does not come: from then on, nothing sounds.

You can go on editing a scheduled Spec: it is built as it is at that time.

When you launch a Spec by hand, the dialog also says if something is missing in its project, and you can launch it all the same.

## While they work

- They start in the order of the list, two at once. Change it in **Settings**, under **Rails at once**: up to four. A Spec you launch by hand goes first.
- The Specs of a chain are built one after another. If one stops, the ones behind it wait for you, and the rest of the list goes on.
- They follow the same [rules](2-rules-and-limits.md) as any Spec [built alone](1-live-or-alone.md). If the provider's usage limit runs out or the connection drops, they wait and go on by themselves.
- If two in a row stop for the same reason, or right after starting, no other starts until you say so.
- Nothing that works alone makes a sound during the night, even if you launched it by hand.

From the moment you schedule something until it ends, Specrails keeps the computer awake. For a day later than tomorrow, the dialog asks whether to keep it awake until then. Leave it plugged in, with the lid open and without quitting Specrails. If you close the lid, it goes to sleep.

## In the morning {#morning}

At 7:00, or at the time limit if it is later, one notice sums up the whole night: how many Specs were delivered, stopped or did not start. The page shows first what waits for you, then what was delivered and can already be [merged](3-verification-review-and-delivery.md#merging).

- A Spec that stopped offers the same as [any other](1-live-or-alone.md): take it up live, relaunch it with more margin or discard it.
- A Spec that was paused when the time limit came waits for you too. **Go on now** continues it.
- A Spec that did not start waits for you, still saved. Launch it now or leave it for tonight: it never goes to the next night by itself.

## If you change your mind

- For the whole list: **Launch now…**, **Change time and limits…**, **Add Specs…** or **Remove all…**.
- For one Spec: drag it to change its place, or choose **Launch now…**, **Move to another time…** or **Remove from the list**. A Spec you remove stays saved.
- Write in the mission of a Spec that is working and it goes on with you. After half an hour without messages it works alone again, or sooner if you choose **Let it go on alone…**.

## On another computer {#another-computer}

If a project is in Specrails Cloud, its Specs can start on another of your computers. Choose it at the top right of **Scheduled** to see what it has and change it from here, or in **Where** when you schedule or launch.

- It has to be on, with Specrails open and up to date, have the project and [accept what you ask from this one](../cloud/3-ask-another-computer.md#accept-orders).
- The time, the agents and the plan are those of that computer.
- What you see of it is how it was the last time it was read. **Refresh** reads it again.
- A Spec that had a time here leaves this list when you give it one there.

## Ask for it in words {#words}

- **In a mission**: say "leave these three for tonight". The agent shows you its proposal on a card, and nothing starts until you accept it.
- **From your assistant**, through [MCP](../integrations/5-mcp-server.md): it can schedule, change, remove and launch, and tell you how the night went. Before it schedules or launches anything, it waits for your yes.

## What it does not do

It does not wake a computer that is asleep, merge, accept commands for you or repeat every night.
