# The agent safety policy

Agents building a Spec, and agents in missions, work without asking you before each command. A few actions are too risky to leave to them, so Specrails checks every tool call a Claude agent makes against a short deny list before it runs.

## What is blocked

| Blocked | Why |
| --- | --- |
| Force-push (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | It rewrites shared history |
| Pushing to the integration branch | Work reaches it only through a pull request a person merges |
| Deleting a remote branch, or protected branches and branches outside the Spec's own | Branches belong to their Spec |
| `git reset --hard` outside the Spec's own branch | It can destroy someone else's work |
| Merging a pull request | You decide what gets merged |
| Recursive deletes outside the Spec's checkout and temp folders, or with a target that cannot be known | Only the Spec's own files may be wiped |
| Reading or writing credentials such as `~/.ssh`, `~/.aws`, keychains and the Specrails secret store | Agents never need your keys |
| Changing the policy's own files | So an agent cannot switch it off |

Everything else runs as before.

## Processes left running

While it builds a Spec, an agent that starts something that keeps running (your app's server, a watcher) from its own shell, detached with `nohup`, `setsid`, `disown` or a trailing `&`, is turned back and told to start it through Specrails. It then shows in the mission's **Processes**, with its log and a stop: see [background processes](../insights/4-background-processes.md). Parallel work that the same command waits for, and a server it starts and stops itself, go ahead.

## What you see

The agent receives the reason and carries on without that action, or explains what it needs. The conversation shows a **Blocked by Specrails policy** row with the rule and the reason, and the agent actions audit records each denial (see [diagnose a problem with evidence](../settings/3-telemetry-and-diagnostics.md)).

## Where it applies

- Agents building a Spec, each in its own checkout, and missions.
- Claude agents only. With other providers, Specrails sees the command as it runs and stops the work; the branch and the delivery are always made by Specrails, not by the agent.
- macOS and Linux; the policy is not installed on Windows yet.

This is a guard rail, not a sandbox: it stops common destructive commands, but it does not make a hostile agent safe. If the check itself fails, a call that looks like something on the list is still blocked; other calls go ahead. Keep reading the [delivery](3-verification-review-and-delivery.md) before you merge it. The [rules of a rail](2-rules-and-limits.md) add their own limits on top.
