# Work from several computers {#several-computers}

The computers you let in have the same projects in a profile. What you do on one shows on the others within seconds, while they have Specrails open, and what you began on one can continue on another.

## Open the projects on this computer {#open-projects}

Choose the profile in the title bar. In the sidebar, a project that is not on this computer yet has **Open here…**. Say how:

- **Clone it**: Specrails clones its repository from GitHub, with the Git credentials of this computer.
- **Use a folder**: you already have a copy of the same repository.
- **Use a project**: it is already in Specrails on this computer. Its Specs and missions join the ones in the cloud.

**Open all here…** opens the whole profile. It uses what this computer already has, clones the rest one after another and leaves for you what it cannot do, such as a repository that is not on GitHub. It goes on if you close its window.

Then choose **What is missing on this computer**, in the profile's menu in **Settings ▸ Profiles**. It lists the programs, sign-ins, environment variables and repositories those projects need.

## See what the others are doing

- **A Spec or a chain** says which computer is building it, and a Spec also the step it is at.
- **A mission** says which computer has it, and for how long its agent has been working. You can read it here as it grows: what the agent says arrives about once a minute.
- **What waits for you there** shows in its Spec or its mission. You answer it on that computer, or from this one if that computer [accepts its orders](3-ask-another-computer.md).

## Continue here {#continue-here}

Only one computer at a time builds a Spec or writes in a mission. To go on with it on this one, open it and choose **Continue here**. The other computer stops as soon as it finds out.

To choose the computer yourself, open the menu with its name in the box where you write. In a new mission it says where the mission begins; in one that is open, picking another computer takes it there. The other computer has to be on and to [accept orders](3-ask-another-computer.md) from this one. On the phone, the same menu is to the left of the project, and in an open mission you find it by tapping its title. Files you attach on this computer do not go with a mission that begins on another.

- **A Spec** that was being built waits here, stopped, until you start it. It begins from what was already delivered or, if nothing was, from the project's branch. Work that was not delivered stays on the other computer.
- **A Spec of a chain** comes with the whole chain, which waits until you launch it again.
- **A mission** goes on from its messages. The agent here knows what was said, not what else the other one remembered, and changes that were not pushed to the repository stay there.
- **A mission that is building a Spec** comes with that Spec. Specrails tells you before you say yes.

## Decide between two changes {#conflicts}

Specrails puts together what each computer changed. It asks you only when the same thing changed on two of them: the menu says **Needs your attention**, and **Settings ▸ Profiles** shows both. Choose **Keep this one** or **Use the other**. If one can only be read, copy what you need and choose **Close it**.

If two computers gave the same number to two Specs, one of them gets a new number and you are told.

## Without a connection {#offline}

If this computer cannot reach the cloud, you go on working. What you change waits here and goes up when the connection is back, and a build that had started goes on.

You do need the connection to start a build, to deliver, to merge, and to continue here what another computer has.

## What they spend {#spending}

When another computer has spent something, **Analytics** adds it all up and says, under the total, how much each one spent. At the top, choose **All computers** or **This computer**. The others share what they spent by day, not each call, so **Top Specs** and **All invocations** only show what this computer did.

Spending limits count on each computer separately. With a daily limit of 10 dollars, two computers can spend 20 between them. A Spec you continue on another one has its whole limit again there.

## Good to know

- **A computer that is off keeps what it was doing**, and goes on when it is back. If it will not come back, [remove it](5-keys-and-account.md#remove): the [inbox](../getting-started/7-the-inbox.md) of the others then says **Nobody is building it any more**, and you can continue it.
- **Update Specrails on all of them.** On a computer with an older version, a profile written by a newer one is read-only.
- **Commands wait for your yes.** A check or a proof written on another computer does not run on this one until you accept it, in **Project settings ▸ Verification commands** or when you launch the Spec.
- **Deleting is for all of them.** A Spec or a mission you delete goes to **Recently deleted** on every computer.
