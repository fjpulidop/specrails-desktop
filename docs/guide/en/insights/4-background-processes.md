# Background processes

When an agent starts something that keeps running, such as your app's server, Specrails keeps track of it: you can read its output, open the app and stop it.

## See what is running

Click **Processes** next to the message box of a mission. It lists what is running now and what ran before. Click a process to see its logs; you can search them, pause the view, and copy or download what is shown.

If the process serves your app, **App addresses** has the link for this computer and, when the agent exposed it, the one for **Your network**, so you can open it on your phone.

Each Spec's checkout has its own block of ports, so two Specs built at once can each run their app without colliding. See [checkouts and ports](../building/5-checkouts-and-ports.md#ports).

Specrails keeps the history for up to 30 days, and not without limit: the oldest output goes first. Deleting a mission or a project deletes its history too.

## Stop a process

Press **Stop process**. If it fails, try again. When a Spec is closed or discarded, the processes its build left running are stopped.

**Disconnected** means Specrails restarted and no longer watches that process. It may still be running, so check it yourself; Specrails will not stop it for you.

## See what the app is using

While work runs, the status bar shows **App resources**. Click it for the CPU and memory of everything Specrails started.

## Keep the computer awake

A sleeping computer stops the agents. In the desktop app, turn on **Keep computer awake** in **App resources**, or find it in the command palette (**Cmd+K**, or **Ctrl+K** on Windows and Linux). The screen can still turn off. A cup in the status bar says it is on; click it to allow sleep again.
