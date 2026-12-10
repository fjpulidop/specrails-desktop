# Build a reusable custom loop {#loop-builder}

A loop is the process a rail follows: a set of connected steps that repeats until the work is done. **Loops** holds the ones that come with the app, the ones you make and a gallery of templates. They are shared by all your projects.

## Start from one that exists

- **Built-in.** **Implement** and **Fix PR CI** come with the app, plus **Test in Mobile Device** with the mobile testing plugin. You can edit them: after you publish, your version is used everywhere. **Restore original** goes back to the one that came with the app, and **Duplicate** makes a separate copy. They cannot be deleted.
- **Templates.** Click **Use template** to get a copy, adjust it and publish it. For example, **Freestyle** hands the spec to the model with full freedom, **SDD Quick (OpenSpec)** follows a short spec-first process, and **Drift sweep** compares your specs with the code without changing anything. Templates marked **Needs spec** run on a rail; **Standalone** ones run from **Loops**.
- **From scratch.** Click **New loop**.

## Build it

Drag steps from the list on the left and connect them. Select a step to configure it. The main kinds are:

- **AI**: a prompt or an agent role that does the work.
- **Verify** and **Shell**: run your checks or a command.
- **Decision** and **Condition**: choose where to go next. This is how a loop repeats.
- **Approval** and **Question**: wait for you.
- **End**: finishes as success or failure.

The path the arrows draw is the order of the steps. **Arrange** tidies the canvas. A panel lists the problems to fix, and **Preview** shows what each step will send without running anything.

A good loop checks its own work: after each change, run a check, and if it fails send the failure back to be fixed. Give each role only the access it needs.

## Agents, models and effort

Select an agent step to choose its provider, model and reasoning effort, or leave them empty to use those of the mission or rail. Steps with the same role in a loop share these settings.

## Set limits

Open **Advanced settings ▸ Run limits**, so a loop never runs forever:

| Limit | What it does |
| --- | --- |
| **Max iterations** | How many times it may go round |
| **Timeout (min)** | How long the whole run may take. 0 means no time limit |
| **Max cost ($)** | Stops before the next step once the run has cost this much. It may go over by one step |

## Publish and run

A loop is a **Draft** until you press **Publish**. While you edit a published loop, rails keep using the last published version. You cannot change or delete a loop while it is running.

Published loops that need a spec appear in the rail's loop picker. Others start with **Run**, where you choose the project, provider and model, and optionally **Pause and ask at (USD)**, an amount at which the run asks you whether to go on.

In a project with several repositories, choose the repository of each command.

Use **Export** and **Import** to move loops between computers.

## Convert older loops

Loops made with the previous engine may no longer start. If a rail says so, open the loop in **Loops** and choose **Convert to Core**. It saves a draft; review it and publish it. The original can still be exported.

**Core migration check** appears while you have older loops. Press **Check** to see which ones need attention. It changes nothing.
