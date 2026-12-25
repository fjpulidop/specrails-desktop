# Connect an AI provider {#ai-providers}

Specrails works with the AI you already have: a coding CLI signed in on your computer (Claude Code, Codex, Gemini or Kimi), or a model you run yourself. Your provider account and its billing stay yours.

## Connect a CLI

1. Install the CLI with its official instructions and sign in with the account you want to use.
2. Open **Settings ▸ AI providers**. Specrails finds the CLIs on this computer and shows whether each one is signed in.
3. Choose the provider, model and effort in each mission. The Spec it defines is built with the same ones.

Being signed in does not guarantee quota for the next call. If a call fails because of sign-in or an old version, fix that before you build anything.

## See how much of your plan is left

The status bar shows a small ring per provider that fills as you use your subscription. Click it for every usage window and when each one resets. **Settings ▸ Subscription usage** shows the same in more detail. The figures include what you use outside Specrails.

## Add a local engine

A local engine is any server with an OpenAI-compatible endpoint.

1. In **Settings ▸ AI providers**, choose **Show provider connections** and then **Add local engine**.
2. Enter an id and the **API base URL**, for example `http://127.0.0.1:11434/v1`.
3. If the server needs a key, enter the **name** of the environment variable that holds it. Specrails never stores the key.
4. Press **Test connection**. It lists the models the server offers.
5. Pick a **Default model** and save.

The engine is then available in missions.

- **Context window (tokens)** must match your server's real size. Missions need a large one: 64k tokens or more.
- **Agent loop** is **Compact** for small models (under about 30B) or **Free** for strong ones. **Recommended for small models** sets the options that work best with 7–14B models.
- **Cost** stays unknown unless you enter rates; then it is marked as estimated.
- Attachments do not work with local engines.

Quality depends on the model. Try it on a small Spec, live, before you leave it a whole change alone.

If the app says the variable is not set, that is because an app opened from the Dock, Finder or the Start menu does not see your shell's variables. Set it system-wide, or start Specrails from a terminal that has it.

## What leaves your computer

Specrails keeps its records on your computer. The provider you choose receives the messages, files and references that a request needs. A local engine receives them on your own server.

The projects you put in a cloud profile also go to Specrails Cloud, encrypted. See [what goes and what does not](../cloud/1-profiles.md#what-travels).

Providers differ in what they support, such as reasoning effort or steering a reply in progress. See [connectors and sub-agents in missions](../missions/6-organize-missions.md).
