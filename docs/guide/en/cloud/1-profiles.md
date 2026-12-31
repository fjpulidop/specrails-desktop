# Cloud profiles {#cloud-profiles}

A cloud profile keeps the projects you choose in step between your computers, and lets you follow them from your phone. It is optional: without one, Specrails needs no account and your projects stay on this computer.

## Choose which projects you see

The menu at the left of the title bar shows them by profile:

- **Local**: the projects that are only on this computer.
- **Your cloud profiles**, by name. Each one groups projects that go together, such as work, home or a client.
- **All**: every project at once.

Under each profile it says how it stands: **Up to date**, **Updating**, **No connection** or **Needs your attention**.

## What goes to the cloud and what does not {#what-travels}

Specrails Cloud keeps a copy of what is in your profiles. It is encrypted on your computer before it leaves, and only the computers and phones you let in can read it. The server cannot.

What goes, for each project you put in a profile:

- Its name and the address of its repositories, so that another computer can open it.
- Its Specs and chains, with their history and how each build is going.
- Its missions, with everything said in them, their time and their spend.
- Its settings, rules and instructions. Everything goes as it is written, verification commands and messages included: keep no secrets in it.
- What each computer spends on it, added up by day.

Your app preferences go too, such as the theme, the language and the spending limits.

What does not go:

- **Your code.** It lives in your repository and moves between computers with Git, as always. What a mission quotes of it goes with its messages.
- **Your keys and sign-ins** for Claude, Codex and the other providers, and the values of environment variables. Only the names of the variables go.
- **Attached files.** Of those in a mission, the other computers see the names; of those in a Spec, nothing. The phone can ask for the pictures of a mission: the computer that has them sends them encrypted, and they are erased from the cloud when they arrive, or within the hour.
- **What your checks and proofs print.** The other computers see whether they passed.
- **Projects in Local**, and missions with no project.

## Begin

1. Open **Settings ▸ Profiles** and choose **Sign in with GitHub**. Your browser opens to finish it. GitHub only tells Specrails who you are: it gives no access to your repositories.
2. Choose **New profile…** and give it a name.
3. In the new profile, choose **Move a project here…**. The window says what goes and what stays. **Move to the profile** puts it there.
4. Create your recovery code, as the next section explains.

Specrails Cloud is not open to everybody yet: for now, only GitHub accounts with an invitation can sign in. Without one, Specrails tells you and goes on working on this computer as before.

## Keep a recovery code {#recovery-code}

In **Settings ▸ Profiles**, under **Recovery code**, choose **Create a code**. Keep it where you keep your passwords, then choose **I have saved it**: after that it is not shown again.

The code opens your profiles on a new computer if you lose all the others. Without it, and with none of your computers left, nobody can open them there, not even us.

## Add another computer {#second-computer}

1. On the new computer, open **Settings ▸ Profiles** and sign in with the same GitHub account. It shows some letters.
2. On a computer that is already in, open **Settings ▸ Profiles**. Under **A computer wants to come in** it shows letters too.
3. Compare them. If they are the same, choose **They are the same** on the new computer, and then **They are the same: let it in** on the other. If they are not, do not go on: someone could be getting in the middle.

If you no longer have another computer, choose **Use the recovery code** on the new one and type your code.

The new computer then has your profiles: it can read all of them, and change them. The next page explains how to [open their projects there](2-several-computers.md).

## Good to know

- **Nothing is built in the cloud.** Your agents go on working on your computers, with your own providers. A computer that is off, asleep or with Specrails closed builds nothing.
- **Your folders stay where they are.** Moving a project to a profile moves no file of your code.
- **A profile is only yours.** It joins your own computers and phones. It does not share a project with other people: that is still done with Git.
- **Room is limited**: 20 profiles, 20 computers and 5 phones, with 50 MB in each profile and 100 MB in all. If the missions of a project do not all fit, the ones where nothing has been said for longest stay on their computer, and Specrails tells you.
