# Create a new product

When you have an idea but no code yet, the Project Builder turns it into a plan, a new repository and a first set of specs ready to build.

## Describe the idea

1. Choose **Add project** in the sidebar, then **New project**.
2. Choose the AI and write one or two sentences about your app. If you would rather not decide, choose **Surprise me**: the Builder proposes everything and you approve or change it.
3. Answer the Builder's short questions.

The Builder only talks and plans at this stage. It works with AIs that can run in a read-only mode, so some may not be available.

You can leave at any time. Your plan is saved: the next time you open the Builder, pick it up under **Continue where you left off**.

## Approve the blueprint

The **Blueprint** panel fills in as you talk: the product, its core flow, the platform, the stack, the milestones and any assumptions. In Mission it takes the place of the side panel; if you don't see it, show the right sidebar with the button in the title bar or **Option+Cmd+B** (**Ctrl+Alt+B**).

When everything is decided, choose **Approve & generate specs**, or type what you want to change. The Builder writes 5 to 10 specs for the first milestone and checks their quality. Click a spec in the panel to read it in full.

**Ready to create specs?** shows what is missing. If the check finds problems, choose **Ask the Builder to fix these**.

## Create the project

Choose **Create specs**. Until you confirm the next form, nothing is written to disk:

- **Project name** and **Location**: a new folder, or an empty one.
- **AI providers**: those the project may use.
- **Create private GitHub repository**: optional. It appears when the GitHub CLI is installed, and needs you to be signed in to it.

**Create project** makes the folder and its Git repository, adds the project to Specrails and puts the specs in its backlog with the label **M1**.

## Launch the first milestone

Choose **Launch Milestone 1**, or **Open the project** to look first. To launch it later, open **Blueprint** in the project's right sidebar, where you can also choose the AI that runs it.

The specs run one at a time, each on its own rail, in the order they depend on each other. **When a spec is fully built, Specrails merges it into your local integration branch by itself**, so the next one builds on it. **Continue automatically** decides what happens then:

- **On**: the next spec starts on its own.
- **Off**: Specrails stops after each one and waits for **Launch next rail**.

A milestone pauses if a spec fails or cannot be merged. It then appears in the [inbox](7-search-inbox-and-live-board.md#inbox) with **Resume**. **Cancel chain** stops launching more specs; what is already running continues.

To review every change before it is merged, launch the specs yourself from the Board instead. See [rails and jobs](../pipeline/1-rails-and-jobs.md).

## Plan the next milestones

**Blueprint** shows each milestone's progress. For the next planned one, choose **Generate M2**. The Builder reads the code you have now and proposes its specs. Adjust them by talking, then add them to the backlog with the **Commit … specs as M2** button.

This works only for projects created with the Builder. For code you already have, [add an existing project](4-adding-your-first-project.md).
