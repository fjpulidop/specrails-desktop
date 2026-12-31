# Keep Jira tied to the project

Jira integration links a project's Specs to the issues of one Jira project. Each issue follows its Spec as it is built. A project with several repositories still has one Jira connection.

## Configure the mapping

Open **Plugins**, choose **Install** on the Jira card (**Manage** if another project already uses it) and pick the project. The wizard has four steps: connect your account (the Jira URL plus an account email and API token for Jira Cloud, or a personal access token for Jira Data Center), choose the Jira project, map statuses (optional; otherwise they are matched by category) and **Connect**. The token is stored encrypted on your computer.

A project syncs with one Jira project; different projects can use different ones. Issues from Jira show on the Board with their key and **Open in Jira**.

## The issue follows the Spec

| The Spec | Its Jira issue |
| --- | --- |
| An Intent is saved as a Spec | A new issue is created |
| Starts being built, live or alone | Moves to in progress |
| Is delivered | Moves to your review status, with a comment linking the pull request |
| Is closed | Moves to done, with the pull request |
| Is discarded | Moves to the status set in **On discard, move issue to**, or back to the backlog |
| Is saved again (restored, or its delivery taken back) | Moves back to the backlog |

An Intent still being defined is never sent to Jira, and a stopped Spec stays in progress. Specrails also polls Jira for changes made on the board, so they appear within the poll interval rather than instantly.

To manage the connection, open **Plugins**, choose **Manage** on the Jira card and pick the project. There you find **Sync now**, the **Sync enabled** switch, the **Pending Jira updates** list with **Retry**, and **Disconnect**. Disconnecting stops the sync and keeps the Specs on your board.

## When an update fails

Specrails retries each update, and one that keeps failing appears in your [inbox](../getting-started/7-the-inbox.md) as **Jira sync failed** instead of being lost. Check that Jira allows that status change, then press **Retry**. If updates stay under **Pending Jira updates**, your token may have expired: press **Disconnect** and connect the project again with a new token.
