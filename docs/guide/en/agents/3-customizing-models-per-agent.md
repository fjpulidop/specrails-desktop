# Choose a model per role

Planning a change is harder than making a simple edit. A profile lets you give each agent role the model it deserves.

## Change a model

1. Open the [Agents page](1-meet-the-agents.md), then **Profiles**.
2. Select a profile.
3. Choose a model for each agent.
4. Choose **Save**.

The next run with that profile uses the new models. Runs already started keep theirs.

## Keep two profiles

A simple way to work is to **Duplicate** `default` twice and change only the models:

- `fast`: cheaper models, for small and safe changes.
- `max`: your strongest models, for unfamiliar code or large changes.

Names use lowercase letters, digits and hyphens. A profile must keep the three roles; if something is wrong, **Save** stays off and tells you how many issues to fix.

Keep a strong model on the reviewer even in `fast`: it is the last check before the result reaches you.

## Without profiles

You can also choose the [AI and model of a rail](../pipeline/4-picking-an-engine-per-rail.md). For your own loops, set the agents and their models in the [Loop Builder](../pipeline/5-the-loop-builder.md).
