# Know what to back up

Your code and Specrails' own records live in different places. Git protects your code. It does not protect your Specs, so back up both.

## Where everything is

| What | Where | In Git? |
| --- | --- | --- |
| Your code | The folders you added | Yes |
| The work on a Spec | Its branch, and its checkout while it is built | Yes, once delivered |
| Your Specs: each with its criteria, decisions, proofs and reviews | `~/.specrails/projects/<project>/specs` | No |
| Missions and app settings | `~/.specrails` | No |
| A copy of the projects in a [cloud profile](../cloud/1-profiles.md) | Specrails Cloud, encrypted | No |

Specrails does not change your `.gitignore` or leave its own files in your repository.

> **Deleting `~/.specrails/projects` deletes your Specs.** Git has no copy of them.

## Make a backup

1. Quit Specrails, so nothing is being written.
2. Copy the whole `~/.specrails` folder somewhere safe. **Settings ▸ About** shows the exact location of the database.

If you have [cloud profiles](../cloud/1-profiles.md), that copy has their keys too: keep it where nobody else can read it.

To restore, quit Specrails and put the folder back. Keep the original copy until you have checked your projects. Do not delete the folder to fix a startup error: [report the problem](9-server-recovery-and-problem-reports.md) instead.

A [cloud profile](../cloud/1-profiles.md) is not a backup: what you delete on one computer is deleted on all of them.

## Before you remove a project

Removing a project from Specrails never deletes your code, but it **deletes the project's Specs and history**. Adding the folder again does not bring them back. Make a backup first if you may need them.

If the project is in a cloud profile, the cloud keeps its Specs and missions: you can [open it here again](../cloud/2-several-computers.md#open-projects).

## Disk space

A Spec's checkouts are taken off the disk by themselves a day after it is closed or discarded, without losing anything. See [checkouts and ports](../building/5-checkouts-and-ports.md).

## Find a setting

Press **Cmd+K** (**Ctrl+K**) and type `/` to search every setting. These are the ones no other page explains:

- **Settings ▸ AI providers ▸ Mission agent**: your own instructions for every mission, whether agents may use public GitHub repositories, and where they clone them.
- **Settings ▸ AI providers ▸ Connectors in missions**: which connectors of your providers missions may use.
- **Settings ▸ Webhooks**: tell other tools when a Spec moves. See [webhooks](../integrations/6-webhooks.md).
