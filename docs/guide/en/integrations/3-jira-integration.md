# Keep Jira tied to the project

Jira integration links a project's specs to the issues of one Jira project and keeps their statuses in sync as work runs. A project with several repositories still has one Jira connection.

## Configure the mapping

Open **Plugins**, choose **Install** on the Jira card (**Manage** if another project already uses it) and pick the project. The wizard has four steps: connect your account (the Jira URL plus an account email and API token for Jira Cloud, or a personal access token for Jira Data Center), choose the Jira project, map statuses (optional; otherwise they are matched by category) and **Connect**. The token is stored encrypted on your computer.

Check the imported specs before you launch work. Don't copy a Jira ticket just to change another repository: one spec can target several. A project syncs with one Jira project; different projects can use different ones.

## Follow the sync

Launching a rail moves the linked issue to in progress. A successful run moves it to your review status, and it reaches done only when the delivery's pull request is merged or you accept the local result; a failed run goes back to to do with a comment that includes the result, run id, cost and duration. Specrails polls Jira for changes made on the board, so they appear within the poll interval rather than instantly. A spec created in an [Intent](../missions/6-intent-mode.md) reaches Jira only when its delivery reaches review.

Specs that come from Jira show their key on the card, with **Open in Jira**. To manage the connection, open **Plugins**, choose **Manage** on the Jira card and pick the project. There you find **Sync now**, the **Sync enabled** switch, the **Pending Jira updates** list with **Retry**, and **Disconnect**. Disconnecting stops the sync and keeps the specs on your board.

Discarding a spec normally deletes it. To move its Jira ticket to a status instead, choose one in **On discard, move issue to**.

## When an update fails

A finished run does not prove that Jira accepted the change. Specrails retries each update, and one that keeps failing appears in your inbox instead of being lost. Check that Jira allows that status change, then press **Retry**. If it says **Jira disconnected**, your token expired: press **Reconnect**.
