# Diagnose a problem with evidence {#telemetry}

A useful problem report identifies the application version, affected operation and observable failure without exposing unrelated project data.

## Capture the relevant state

Note your operating system, Specrails version, AI provider, the run or mission, the step that failed and the exact error. If the app looks empty, check the status bar first: it may only have lost its local server, and your data is still there.

For delivery problems, identify the repository, branch and action. Preserve local changes and worktrees until the failure is understood. For browser problems, say whether you used the native app or the browser version.

## Save a problem report

**Report a problem** saves a ZIP on your computer; nothing is uploaded. Open it from **Settings ▸ About**, from the banner after a server stop, or by typing *report a problem* in the command palette. Before saving, the window lists every file and shows its content: versions and operating system, app settings without secrets, server logs, unexpected stops and moments the app was unresponsive. Tokens, keys, passwords and credentials in URLs are redacted and your home folder appears as `~`, but read the files before sharing: a project or file name can still appear.

## If the local server stops

Specrails restarts it by itself and tells you why it stopped. See [if the local server stops](9-server-recovery-and-problem-reports.md).

## Share a bounded report

Remove credentials, session tokens and unrelated source from logs or screenshots. Send the steps that reproduce the problem, and what you expected, through the project's [issue tracker](https://github.com/fjpulidop/specrails-desktop/issues).

## Pipeline telemetry

Pipeline telemetry records traces, metrics and logs of queued pipeline jobs locally, in the standard OpenTelemetry format. It is on by default for projects without a saved choice; switch it off in **Project settings ▸ Telemetry ▸ Pipeline telemetry**. When a job has telemetry, the **Export diagnostic** button on the job's page downloads a ZIP with the job's metadata, signals, log and a readable summary. Loop runs and missions are not recorded. Nothing is sent anywhere.

The same section has **Agent actions audit**: a log of what agents read, wrote and ran in this project. Choose how many days to keep it; you can export it from a job or from the review. Contents of files and environment values are never stored.

## Completion evidence

Each loop run keeps its own result, with or without telemetry. It shows separately whether the run finished, whether the work was accepted and what was delivered. See how to [read the implementation result](../pipeline/2-the-job-detail-view.md).
