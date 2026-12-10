# The agent safety policy

Agents in rails, loops, Intent sessions and missions work without asking you before each command. A few actions are too risky to leave to them, so Specrails checks every tool call a Claude agent makes against a short deny list before it runs.

## What is blocked

| Blocked | Why |
| --- | --- |
| Force-push (`--force`, `--force-with-lease`, `+branch`, `--mirror`) | It rewrites shared history |
| Pushing to the integration branch | Work reaches it only through a pull request a person merges |
| Deleting a remote branch, or protected branches and branches outside the run | Branches are cleaned up with the delivery |
| `git reset --hard` outside the run's own branch | It can destroy someone else's work |
| Merging a pull request | You decide what gets merged |
| Recursive deletes outside the run's worktree and temp folders, or with a target that cannot be known | Only the run's own files may be wiped |
| Reading or writing credentials such as `~/.ssh`, `~/.aws`, keychains and the Specrails secret store | Agents never need your keys |
| Changing the policy's own files | So an agent cannot switch it off |

Everything else runs as before.

## What you see

The agent receives the reason and carries on without that action, or explains what it needs. The run log or the mission shows a **Blocked by Specrails policy** row with the rule and the reason, and the agent actions audit records each denial.

## Where it applies

- Isolated rails, loops and Intent sessions, each in its own worktree, and missions.
- Claude agents only. For Codex runs, Specrails keeps checking the branch and the delivery after each turn.
- macOS and Linux; the policy is not installed on Windows yet.
- Runs that work directly in your project folder instead of a worktree are not covered.

This is a guard rail, not a sandbox: it stops common destructive commands, but it does not make a hostile agent safe. If the check itself fails, a call that looks like something on the list is still blocked; other calls go ahead. Keep reviewing the [delivery](../missions/3-review-and-delivery.md) before you accept it.
