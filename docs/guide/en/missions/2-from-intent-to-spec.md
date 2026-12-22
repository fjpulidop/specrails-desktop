# From Intent to Spec

Before anything is built, the agent writes down what you want as an **Intent**. When it is complete and you have accepted it, you save it as a **Spec**: from then on it is what the agent builds, and its criteria change only by amendment.

## The Intent card

When the agent has understood you, it presents the Intent. A row above the message box shows it, and the **Spec panel** opens by itself the first time. You can correct every field by hand, or by telling the agent.

| Field | What goes in it |
| --- | --- |
| **Title** | One line that names it |
| **Problem** | Why this is worth doing |
| **Outcome** | What will be true when it is done |
| **Criteria** | Each one, something anyone can look at and answer yes or no |
| **Constraints** | What has to be respected: technique, compatibility, style |
| **Out of scope** | What is not to be touched |
| **Open questions** | What the agent could not settle by reading the code |
| **Repositories** | With several repositories: the ones its work changes |

An Intent says what and why, never how. The how is the agent's. If you need to impose part of the how, put it in **Constraints**. In a project with several repositories, **Repositories** says which ones its work changes. The agent finds them by reading the code; you correct them on the Intent, or on the saved Spec until it is built. Without them it is neither saved nor built.

## Accept the criteria

The criteria are yours. The agent proposes their wording, marked **Worded by the agent**; none counts until you **Accept** it (**Accept the N pending** takes them all). You can change, remove or **Add a criterion**.

Each criterion has a kind:

- **Can be checked**: a test or some evidence will show it.
- **For you to judge**: only you can say whether it is met, for example “it looks calm”. It never holds a delivery back; the delivery lists it for you to look at.

## Settle the open questions

Answer each question, or choose **You decide**: the agent will decide while it builds and record why.

## Check with a fresh reader

Before it is saved, Specrails gives the Intent to a fresh reader: another model that has not seen your conversation, exactly as an agent building it alone would receive it. The reader marks vague criteria, parts of the outcome no criterion covers, and anything it would have to guess. It may suggest splitting an Intent that holds two independent results.

Each mark sits next to what it affects. **Use the suggestion**, **Add as a criterion**, rewrite it yourself, or choose **It is fine as it is**. A mark that asks a question has its own answer box: write your answer, or choose **Leave it to the agent**. Either way it becomes one of the open questions. The agent in the conversation sees the same marks and can help settle them. **Check with a fresh reader** reads it again; after the first reading, only what changed is read.

## Let Auto Check do it

**Auto Check** settles all of it for you, one pass after another, until the Spec is saved. It accepts the criteria, leaves every question to the agent, takes the reader's suggestions, and has what changed read again. The button shows the pass it is on. It makes at most 4 passes, and each one is a call to the mission's model.

It needs a title, a problem, an outcome and at least one criterion (and the repositories, when there are several). **Stop** ends it, and so does editing the Intent; what it had settled stays. If something cannot be settled without you, it stops and says so. At the end it lists the criteria it reworded or added and the questions it left to the agent: look at them before you build, because you have not read them yet.

In a plan with several Intents, **Auto Check all** does the same with every one, in order, and saves each. An Intent that needs you is left and it goes on with the next; **Stop** ends the whole walk. Each row then says what was settled in that Spec. It never launches the plan.

## Save it

**Before it can be saved** lists what is missing: a title, a problem, an outcome, at least one criterion, criteria waiting for your acceptance, questions neither answered nor left to the agent, and reader's marks not settled. When nothing is missing, **Save as Spec**.

A saved Spec gets its number and appears on the Board. Then build it: **Build it live** or **Launch on a rail…**. See [live or alone](../building/1-live-or-alone.md). Or leave it saved and build it later.

## A plan of several Specs

For something bigger, the agent can present several Intents in order: a plan. A strip above the message box shows it (**Plan of N Specs**). Each Intent is accepted, read and saved like any other. Once they are all saved, the plan can be launched as a [chain](../building/4-chains.md).

## Specs without a conversation

An assistant connected through [MCP](../integrations/5-mcp-server.md) can also present an Intent. It goes through the same checks, and saving it stays yours. An older Spec with no criteria opens as an Intent the first time you build it.
