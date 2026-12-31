# Use the project terminal {#integrated-terminal}

The integrated terminal gives you a shell of your own next to your missions and your board.

## Open it

Outside a mission, press **Cmd+J** (**Ctrl+J** on Windows and Linux) or use the toggle at the right end of the status bar. You can keep up to ten sessions per project, each in its own tab that you can rename. These start in the project folder with your shell profile, and keep running when you hide the panel, switch tabs or switch projects; only closing a session ends it. The panel's state is remembered per project, and **Cmd+F** searches the scrollback.

Inside a mission the terminal is a tab of the mission, not a bottom panel, and the status bar has no toggle. Use the terminal button in the mission's title bar, or **Cmd+J** (**Ctrl+J**) to switch between the terminal and the conversation. **+** opens another one, double-clicking a tab renames it, and closing it ends its session. While the mission is building a Spec, new terminals start in that Spec's checkout; otherwise in the project folder. Mission tabs are not restored after you quit the app. The **▶** button on a command in a reply runs it right there and shows its output in a box under it, where you can stop it or open it in a terminal tab.

The commands of a mission run in one terminal, the same one that **Cmd+J** opens: a variable or a folder that one of them sets is there for the next, and for what you type yourself. While one goes on, like a server, the next runs in another terminal that starts in the same folder with the same environment variables. Stopping a command asks it to end, as **Ctrl+C** does; press it again to end it by force. The terminal stays either way. If you close it, the next command starts in a clean one.

## Confirm the directory

Check the selected project, repository and current directory before running a command. In a multi-repository project, similar relative paths can refer to different code. A terminal opened outside a mission does not follow a Spec's checkout: to look at what an agent is building, `cd` into that checkout.

Use the project's documented development and verification commands. Keep long-running services visible, and stop the process you started when it is no longer needed.

## Observe agent-owned services

For a server an agent started, open [Processes](4-background-processes.md). That view keeps bounded logs and the process identity even after the live chip disappears.

Terminal output and process logs can contain application data or secrets. Review them before copying or attaching them to another service.
