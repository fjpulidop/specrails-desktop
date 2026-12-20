# Mission applications and process logs

The agent starts applications, development servers and watchers with `specrails_system(background, op:"start")`, using the command the person approved (`options.command`, `options.confirmed: true`). The process belongs to the mission, the project and the chosen repository, and shows as a pill above the composer. In a project with several repositories the agent passes `options.repositoryId` so each application starts in the right folder.

The command should keep the server in the foreground, for example `npm run dev`. No `nohup` or trailing `&`: Specrails runs it in the background and keeps control of it.

Before starting another copy, the agent lists its own conversation's processes with `specrails_system(background)` (`op: "list"`). Starting returns `pid` and `processId`; the latter identifies the run even if the system reuses the PID later. A started command is not a ready application: reading its logs for the URL or a startup error is part of the same request and needs no further confirmation.

## Stopping an application

The pill's X asks for the stop at once. While it is confirmed the pill reads "Stopping" and stays visible. Specrails closes the process group or tree, gives it time to end normally, and forces it if it does not answer. The shell exiting alone does not count as stopped.

If the request or the stop fails, the error shows with a retry. Retries keep the run's identity and never reach another process with the same PID. The state is checked again during the stop, on reconnection and when the window comes back.

Closing a project or Specrails applies the same stop. The server waits a bounded time for the cleanup before it exits.

## Reading the logs

Clicking the pill's body opens the inspector; stop and open are separate controls, both reachable by keyboard.

The **Processes** button in the composer opens the mission's history, including finished runs whose pills are gone. Search by command, folder, repository, PID or state; select a run to open its logs.

The inspector shows command, folder, repository, state, duration and exit result, and offers:

- Standard output and errors, even before a line break.
- Text search and a filter for `stdout` or `stderr`.
- Pause and follow; scrolling up stops following.
- Copy and download of the filtered view.
- Read errors and truncation notices, with retry.

Terminal sequences become text; no HTML runs and no control links open.

## Retention

History is kept in `~/.specrails/background-processes.sqlite`, separate from the main database. Per run: up to 10,000 lines of up to 4,000 characters, for 30 days; at most 1,000 finished runs and 256 MiB of text in total. The oldest goes first when a limit is reached.

In memory, the last 2,000 lines are kept. The inspector shows at most 2,000 lines and 512 KiB and says when it truncates. MCP returns a shorter tail so the agent's context is not flooded, and pages the history with `limit` and `offset`.

Output is written in batches every 250 ms; a normal stop flushes them, a crash can lose the last fraction of a second. Deleting a mission or project deletes its history.

After a restart, runs that had not confirmed their end show as **Disconnected**: Specrails lost track of them, which does not prove the system process stopped. Their logs stay readable, and Specrails never signals an old PID.

Only process groups or trees Specrails created are stopped. An application that detaches on purpose and starts an outside service has to be managed as that service. This is not a replacement for an operating-system supervisor, and it never stops other processes because they share a port.

## Ports

Specrails listens on `127.0.0.1:4200` by default. Another server can hold `[::1]:4200` at the same time (same port, different address family), so the development proxy, authentication and WebSocket reach Specrails over explicit IPv4. In development, `SPECRAILS_DEV_SERVER_PORT` (or `SPECRAILS_PORT`) sets the API port and `SPECRAILS_DEV_CLIENT_PORT` the client; they must differ. Give your own applications other ports.

If a mission request gets HTML, an invalid answer or no confirmation, it shows an error and keeps the draft with its references and attachments. It never resends something whose outcome is unknown.

## Where it lives in the code

`server/transient-children.ts` runs the processes and batches their output. In `server/modules/terminals/runtime/`: `background-process-store.ts` keeps the history, `background-process-control.ts` talks to the operating system, and `background-process-service.ts` serves both REST and MCP.
