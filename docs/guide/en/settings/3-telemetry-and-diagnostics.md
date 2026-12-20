# Diagnose a problem with evidence {#telemetry}

A useful problem report identifies the application version, the affected operation and the observable failure without exposing unrelated project data.

## Capture the relevant state

Note your operating system, Specrails version, AI provider, the mission or Spec, the step that failed and the exact error. If the app looks empty, check the status bar first: it may only have lost its local server, and your data is still there.

For a Spec, note its number, its state and what its panel says under **Last verification** and **What the supervisor did**. Keep its checkout and branch until the failure is understood. For browser problems, say whether you used the native app or the browser version.

## Save a problem report

**Report a problem** saves a ZIP on your computer; nothing is uploaded. Open it from **Settings ▸ About**, from the banner after a server stop, or by typing *report a problem* in the command palette. Before saving, the window lists every file and shows its content. See [if the local server stops](9-server-recovery-and-problem-reports.md#report-a-problem).

## Agent actions audit

**Project settings ▸ Agent audit ▸ Agent actions audit** keeps a log of what agents read, wrote, ran, called over MCP or fetched in this project, including every action the [agent safety policy](../building/6-agent-safety-policy.md) blocked. Choose how many days to keep it. Contents of files and environment values are never stored. Nothing is sent anywhere.

## Share a bounded report

Remove credentials, session tokens and unrelated source from logs or screenshots. Send the steps that reproduce the problem, and what you expected, through the project's [issue tracker](https://github.com/fjpulidop/specrails-desktop/issues).
