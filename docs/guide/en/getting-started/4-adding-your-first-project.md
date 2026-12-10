# Add a project and its repositories

A project is a product with one shared backlog. It can hold one repository, several repositories, or extra folders used only as context.

## Choose how to start

Choose **Add project** in the sidebar. Specrails asks how you want to begin:

| Choice | Use it when |
| --- | --- |
| **Existing project** | The code is already on your computer or on GitHub |
| **New project** | You only have an idea. See [create a new product](8-create-a-new-product.md) |
| **Talk it through in a mission** | You are not sure which repositories you need. Tell the agent your goal: it finds the repositories that fit, or creates one, and sets the project up with you |

## Add an existing project

1. In **Project path**, choose the folder with your code. To get it from GitHub, choose **Clone from GitHub**, then give the repository and a new folder for it. Cloning uses the Git credentials on your computer.
2. Give it a **Display name** if you want one. Otherwise Specrails uses the folder name.
3. If the product has more than one folder, open **Multi-repository setup** and add the others.
4. Choose **Add project**.

Specrails checks the required tools first. If something essential is missing, the button stays off and **More info** shows how to install it.

The project appears in the sidebar at once, and missions, Intent and specs work right away. In the background Specrails prepares its own files for the project. If that fails, the project's row says **Workspace setup failed — click to retry**.

Adding a project does not change your repository. Specrails keeps its files in its own folder; see [where your data lives](../settings/4-where-your-data-lives.md).

## Change it later

Open **Project settings ▸ General ▸ Project workspaces and context folders** to add, edit or detach folders and choose each repository's integration branch. A folder without Git is **Context only**: agents can read it, but a run cannot deliver changes in it.

## Select what a spec may change

A spec with no selection changes the primary repository. Select every repository a change needs before you launch it. See [several repositories](6-multiple-repositories.md).

## Several projects on one repository

You can add a repository that another project already uses. The projects are independent: each has its own specs, runs and settings. Only the code is shared. Removing one project leaves the others intact.

Next: [find your way around](5-the-dashboard-tour.md) and [your first mission](../missions/1-first-mission.md).
