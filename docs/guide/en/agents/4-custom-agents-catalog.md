# Add custom agents

A custom agent is a role you write yourself, for example one that reviews security or database changes. Add it when you keep asking for the same specialized work.

## Create one

Open the [Agents page](1-meet-the-agents.md), then **Catalog**. Choose how to start:

- **Template**: a library of ready-made agents for engineering, testing, security, product and more. Choose **Open in Studio →** to adapt one.
- **Generate**: describe the agent and Claude drafts it for you.
- **Blank**: write it from scratch.

Its name must start with `custom-`. Review the text and save it. Later, **AI Edit** helps you improve it.

The three built-in roles are in the catalog too, read-only. **Duplicate** one to start from it.

## Write a good one

Give it one narrow job. Say what it should look at, what it must do and what it must answer. For example: "Compare an API change with the code that calls it and list every incompatibility."

## Use it

Add the agent to a [profile](2-profiles-and-the-balanced-default.md), and a routing rule that says which tasks it gets. Work without a matching rule goes to the developer. If no rule points to your agent, Specrails warns you when you save.

Custom agents belong to the project and are kept with Specrails' own data, not in your repository. Include them in your [backup](../settings/4-where-your-data-lives.md).
