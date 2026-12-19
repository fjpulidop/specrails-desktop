# Use the project terminal {#integrated-terminal}

The integrated terminal gives you a shell of your own next to your missions and your board.

## Open it

Press **Cmd+J** (**Ctrl+J** on Windows and Linux) or use the toggle at the right end of the status bar. You can keep up to ten sessions per project, each in its own tab that you can rename. They start in the project folder with your shell profile, and keep running when you hide the panel, switch tabs or switch projects; only closing a session ends it. The panel's state is remembered per project, and **Cmd+F** searches the scrollback.

## Confirm the directory

Check the selected project, repository and current directory before running a command. In a multi-repository project, similar relative paths can refer to different code. A terminal tab does not follow a Spec's checkout: to look at what an agent is building, `cd` into that checkout.

Use the project's documented development and verification commands. Keep long-running services visible, and stop the process you started when it is no longer needed.

## Observe agent-owned services

For a server an agent started, open [Processes](4-background-processes.md). That view keeps bounded logs and the process identity even after the live chip disappears.

Terminal output and process logs can contain application data or secrets. Review them before copying or attaching them to another service.
