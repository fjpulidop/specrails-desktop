# Your first mission

A mission is a conversation with an agent about your project. Say what you want to achieve; the agent looks at the project, agrees with you on what to build and gets it built.

## Give the agent a useful brief

Choose the project first, then describe the outcome. For example: “Add password recovery. Check the API and the frontend, and agree with me on what counts as done before you build anything.” Mention limits, existing behavior and how you will judge the result.

The agent first asks about the users, the limits and how you will know it worked. Then it shows an [Intent](6-intent-mode.md) card for you to agree. The **Start from a problem** chip on the mission home starts that interview.

In the message box:

- **@** references a project, spec or mission. If your project has several repositories, check the repository name when files share a name.
- **#** references a job, run or ID, and specs too.
- **/** shows the actions for where you are.
- **+** attaches files or a browser capture. Never attach passwords or keys.

## Choose what the agent may do {#permission-levels}

The message box shows the mission's permission level. **New missions start at Autonomous**, the highest level, until you pick another one.

| Level | What the agent can do by itself |
| --- | --- |
| **Observe** | Read only. Nothing changes |
| **Edit** | Also create and edit things you can undo, such as specs |
| **Operate** | Also launch AI work, which costs money |
| **Autonomous** | Also delete things and stop processes, which you cannot undo |

Click the level, or press **Shift+Tab** in the message box, to move to the next one. Going up to Autonomous asks you to confirm with **Switch to Autonomous**; press **Shift+Tab** again to return to **Observe** instead. You can change it at any moment, and the level you choose becomes the starting level of your next missions.

If the agent needs more than the level allows, it asks you to raise it. Whatever the level, the agent writes code only in an [Intent session](6-intent-mode.md) or on a rail, never directly in your project folder.

## From conversation to work

Once the intent is agreed, choose how to go on:

- **Explore** builds it with the agent in an isolated Intent session.
- **Delegate** has the agent write the spec for you to review, and a rail builds it. The agent hands you a launch card with the rail, engine, model and loop filled in; adjust it and press **Play**.

Follow the steps above the message box. When the work is ready, a delivery card appears. The agent saying “done” is not the end: look at what was checked and decide.

While the agent works, sending a message queues it for the next turn. To correct the agent now, use **Steer** on the waiting message. **Stop** ends the turn.

Next: [direct a running agent](2-steering-and-receipts.md), then [review the delivery](3-review-and-delivery.md).
