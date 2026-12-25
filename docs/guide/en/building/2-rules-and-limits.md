# Rules and limits

A Spec built alone is the Spec plus its rules, and nothing more. The agent settles everything else by itself; if going on would mean breaking a rule, it stops and says which one. Only you change the rules: the agent that builds the Spec cannot.

## The rules of a rail

| Rule | What it means | By default |
| --- | --- | --- |
| **Limit** | The most time the agent may work and the most it may spend on this Spec. Time waiting for a usage limit or the network does not count | Four hours of work, no limit on spend |
| **The machine** | No sudo, no system configuration, no blind downloads, no credentials. It installs tools for the current user only | Strict |
| **Keep the bar** | It never passes by deleting or disabling tests or lowering a threshold. A wrong test is corrected, and it says so | On |
| **What only a person has** | Keys, accounts, payments, permissions of others. It stops and says what it needs | It stops |
| **No progress** | The same failure again and again: first a warning to change approach, then it stops | A warning at the third repeat, a stop at the sixth |
| **Failure of Specrails** | When Specrails itself fails it retries, then stops. It never works around it | One retry |

The same rules hold live, except that live there is no limit on time or spend unless you set one.

## Change them for one Spec

Every rule can be changed for one Spec: before it goes to a rail (**Limits…** on the Intent, **Leave it to build alone…** on a saved Spec), with **Relaunch with more margin…**, or with **Change its rules**. Some examples:

- **Limit**: more, less, or none.
- **The machine**: **Allowed for this Spec only**, one line per install or access it needs. Allow something specific rather than relaxing the whole rule: it is your computer and nobody is watching.
- **Keep the bar**: off, for a Spec that removes a feature and its tests.
- **What only a person has**: **Handed over in advance**, one line per thing it will need and where to find it.
- **No progress**: change **Warn at** and **Stop at**, or turn it off.
- **Failure of Specrails**: more **Retries**.

Each change is written in the Spec, marked **changed for this Spec**, and appears in its pull request.

## The project's defaults

Every new Spec starts with the project's rules. Change them in **Project settings ▸ Rules ▸ Rules of a rail**, or tick **Also use these rules for the next Specs of this project** when you launch one. **Back to the ones Specrails starts with** restores the defaults.

## Spending limits

The Spec's limit is only for that Spec. Daily, weekly and monthly [spending limits](../insights/1-spend-and-limits.md#daily-budget), for the project and for the whole app, hold above it. While one is used up:

- Rails wait (**Waiting for a spending limit to reset or be raised**) and go on by themselves once it resets or you raise it.
- Launching a Spec alone is refused.
- Building live goes on: you are there.

## The guard rails that never change

Some things are not rules but how Specrails is made, live or alone: while defining, the agent cannot change anything; it builds only in its own checkout; it cannot save a Spec, change its rules, mark a criterion as met without a proof that passes, or approve its own review; and only Specrails commits, pushes and opens the pull request. See also the [agent safety policy](6-agent-safety-policy.md).
