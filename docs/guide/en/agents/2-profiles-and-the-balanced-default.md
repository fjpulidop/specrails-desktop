# Use profiles

A profile saves which model each agent role uses, so you can choose a set of models per rail. Profiles are optional: without one, every role uses its usual model.

## Create your first profile

Open the [Agents page](1-meet-the-agents.md) and its **Profiles** tab. With no profiles yet, choose one:

- **Migrate from current agents** creates a profile called `default` with the three roles and your provider's default model. Start here.
- **Blank profile** starts empty.

Profiles work with Claude. Codex and local engines don't use them.

## Use it on a rail

Once a project has a profile, a profile selector appears on its rails when they run Implement with Claude. Choose a profile, or **No profile**; the rail remembers it.

The choice is fixed when you launch. Editing or deleting a profile later does not change a run that already started.

If you choose none, Specrails uses the profile called `default` when there is one.

## Compare them

Run similar specs with different profiles, then open the **Usage** tab. It shows each profile's jobs, how many succeeded, how long they took and the tokens they used. A cheaper model that needs more retries may not save anything.

Next: [choose a model per role](3-customizing-models-per-agent.md).
