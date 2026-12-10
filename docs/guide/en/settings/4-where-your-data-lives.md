# Know what to back up

Your code and Specrails' own records live in different places. Git protects your code. It does not protect your specs, so back up both.

## Where everything is

| What | Where | In Git? |
| --- | --- | --- |
| Your code | The folders you added | Yes |
| The written record of what each change must do (OpenSpec) | `openspec/` in your repository | Yes, when you commit it |
| Your backlog: every spec, with its status and labels | `~/.specrails/projects` | No |
| Agent profiles, custom agents and run history | `~/.specrails/projects` | No |
| Missions and app settings | `~/.specrails` | No |

Specrails does not change your `.gitignore` or leave its own files in your repository.

> **Deleting `~/.specrails/projects` deletes your specs and profiles.** Git has no copy of them.

## Make a backup

1. Quit Specrails, so nothing is being written.
2. Copy the whole `~/.specrails` folder somewhere safe. **Settings ▸ About** shows the exact location of the database.

To restore, quit Specrails and put the folder back. Keep the original copy until you have checked your projects. Do not delete the folder to fix a startup error: [report the problem](9-server-recovery-and-problem-reports.md) instead.

## Before you remove a project

Removing a project from Specrails never deletes your code, but it **deletes the project's specs, profiles and history**. Adding the folder again does not bring them back. Make a backup first if you may need them.

## Reclaim disk from kept worktrees {#retained-worktrees}

Each rail run works in its own Git worktree, a separate copy of your code. When the run is settled, Specrails removes that copy if nothing would be lost. Otherwise it keeps it.

**Settings ▸ Storage ▸ Run worktrees kept on disk** lists them for every project, with their size, how long they have been idle and why they were kept:

1. Select the ones marked **Nothing to lose**, or choose **Select all with nothing to lose**.
2. Choose **Remove**. Branches are kept, unless you also choose **Also delete branches that hold nothing new**.

You cannot select a worktree with uncommitted changes, or with files that exist only there.

**Files kept outside a PR**, in the same place, lists files that Specrails could not confirm as its own after a run. It sets them aside instead of deleting them. Look at them, then delete the ones you don't need.

## Find a setting

Press **Cmd+K** (**Ctrl+K**) and type `/` to search every setting. These are the ones no other page explains:

- **Settings ▸ AI providers ▸ Mission agent**: your own instructions for every mission, whether agents may use public GitHub repositories, and where they clone them.
- **Settings ▸ AI providers ▸ Continue failed runs**: whether Specrails retries once by itself after a failure it knows how to fix.
- **Settings ▸ AI providers ▸ Remembered installs**: the tools you let runs install on your computer. Revoke one to be asked again.
- **Settings ▸ AI providers ▸ Connectors in missions**: which connectors of your providers missions may use.
- **Settings ▸ Code ▸ Editor**: the editor that **Open in editor** uses.
- **Settings ▸ Webhooks**: send a message to a tool such as Slack or Zapier when a job completes or fails, or a daily limit is exceeded. Add the address, choose the events and try it with **Send test ping**. With a signing secret, the receiver can check that a message comes from you.
