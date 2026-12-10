# Shape a spec in Explore

Explore is a conversation with the AI beside a draft of the spec. Use it when you need to investigate or decide something before building.

## Start the conversation

1. Click **New spec** and choose **Explore**.
2. Describe the idea, however rough. **From a website** opens a web page and lets you capture part of it.
3. Press **Continue**.

Ask the AI to look at how things work today and to compare options. Answer the questions that change the design.

## Choose how much the AI sees {#context-scope}

Before you continue, open the **Context:** line and move the slider:

| Level | What the AI can read |
| --- | --- |
| **Minimal** | Only your message. The fastest and cheapest |
| **Light** | Also your specs |
| **Standard** | Also the project's OpenSpec specs |
| **Rich** | Also the project's code |
| **Max** | Same as Rich, and adds a [Contract Layer](4-drafts-and-contract-layer.md) when you save |
| **Desktop** | Same as Max, plus the project's MCP servers and the ones you approved |

Each step costs more; the line shows an estimate when there is one. **Fine-tune** turns each option on or off by hand. Some engines do not support all of them.

## Edit the draft

The draft on the right changes as you talk, and you can edit it directly: title, priority, repositories, labels, description, acceptance criteria and **Out of scope**.

Read it before saving. Being able to read a repository does not mean the spec may change it: only the repositories selected in the draft count.

## Save it

- **Create spec** adds it to the backlog, or **Update spec** if you were editing an existing one.
- **Review** shows what will change first.
- **Save as draft** keeps the conversation as a draft spec. Open it later with **Continue editing**.
- Minimizing keeps the conversation at hand without saving a spec.

When it is ready, put it on [a rail](../pipeline/1-rails-and-jobs.md).
