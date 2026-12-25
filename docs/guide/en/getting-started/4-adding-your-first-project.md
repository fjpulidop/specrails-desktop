# Add a project and its repositories

A project is a product with one shared set of Specs. It can hold one repository, several repositories, or extra folders used only as context.

## Choose how to start

Choose **Add project** in the sidebar. Specrails asks how you want to begin:

| Choice | Use it when |
| --- | --- |
| **Existing project** | The code is already on your computer or on GitHub |
| **New project** | You only have an idea |
| **Talk it through in a mission** | You are not sure which repositories you need. Tell the agent your goal: it finds the repositories that fit, or creates one, and sets the project up with you |

A project that is already in a cloud profile is not added again: [open it from its profile](../cloud/2-several-computers.md#open-projects), and its Specs and missions come with it.

## Add an existing project

1. In **Project path**, choose the folder with your code. To get it from GitHub, choose **Clone from GitHub**, then give the repository and a new folder for it. Cloning uses the Git credentials on your computer.
2. Give it a **Display name** if you want one. Otherwise Specrails uses the folder name.
3. If the product has more than one folder, open **Multi-repository setup** and add the others.
4. Choose **Add project**.

Specrails checks the required tools first. If something essential is missing, the button stays off and **More info** shows how to install it.

The project appears in the sidebar at once, and missions work right away. If preparing the project fails, its row says **Workspace setup failed — click to retry**.

Adding a project does not change your repository. Specrails keeps its own files outside it; see [where your data lives](../settings/4-where-your-data-lives.md).

## Start a new project

Choose **New project**, give it a **Name**, choose **Where to create it** and, if you like, write **What do you want to build?**. **Create project** makes an empty Git repository, adds it as a project and opens a mission in it with your idea as the first message. From there you define what to build with the agent. If the agent plans several steps, the plan can become a [chain](../building/4-chains.md) of Specs.

## Change it later

Open **Project settings ▸ General ▸ Project workspaces and context folders** to add, edit or detach folders and choose each repository's integration branch. A folder without Git is **Context only**: agents can read it, but no Spec can change it.

## Several projects on one repository

You can add a repository that another project already uses. The projects are independent: each has its own Specs, missions and settings. Only the code is shared. Removing one project leaves the others intact.

Next: [find your way around](5-the-dashboard-tour.md) and [your first mission](../missions/1-first-mission.md).
