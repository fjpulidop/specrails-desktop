export function isCodeExplorerEnabled(): boolean {
  return process.env.SPECRAILS_CODE_EXPLORER !== 'false'
}

/**
 * Browser-capture feature ("Add Spec from browser"): an embedded CDP/Chromium
 * browser whose screencast is streamed in-app, plus region-select → screenshot +
 * DOM capture that feeds Add Spec (Quick/Explore). Server-side default ON; set
 * SPECRAILS_BROWSER_CAPTURE="false" to disable the routes + WS endpoint entirely
 * (emergency rollback). The client gates separately on VITE_FEATURE_BROWSER_CAPTURE.
 */
export function isBrowserCaptureEnabled(): boolean {
  return process.env.SPECRAILS_BROWSER_CAPTURE !== 'false'
}

/**
 * Jira integration ("spec = Jira issue", per-project hot-swap local↔Jira).
 * Server-side default ON; set SPECRAILS_JIRA_SECTION="false" to 404 the routes
 * and skip all sync (emergency rollback). The feature is inert until a project
 * actually configures a Jira connection, so default-on is safe. The client gates
 * separately on VITE_FEATURE_JIRA.
 */
export function isJiraEnabled(): boolean {
  return process.env.SPECRAILS_JIRA_SECTION !== 'false'
}

/**
 * Read-only mission agents (mission-read-only-policy). Mission turns spawn with
 * the provider's native read-only boundary (Claude: no write/exec built-in
 * tools; Codex: read-only sandbox; Gemini: plan mode; local engines: read-only
 * tool set) and Core mission sessions get the matching read-only policy, while
 * the `specrails_*` MCP tools stay callable. Default ON; set
 * SPECRAILS_MISSION_READ_ONLY="false" to restore the previous write-capable
 * mission argv and session policy (emergency rollback, no release needed).
 */
export function isMissionReadOnlyEnabled(): boolean {
  return process.env.SPECRAILS_MISSION_READ_ONLY !== 'false'
}

/**
 * In-turn agent policy hook (server/modules/agent-policy): a Claude PreToolUse
 * hook installed in Specrails-owned run directories that denies force-pushes,
 * pushes to the integration branch, destructive git outside the run, recursive
 * deletes outside the run and credential reads. Default ON; set
 * SPECRAILS_AGENT_POLICY_HOOK="false" to stop installing it and remove it from
 * the directories Specrails writes next (emergency rollback).
 */
export function isAgentPolicyHookEnabled(): boolean {
  return process.env.SPECRAILS_AGENT_POLICY_HOOK !== 'false'
}

/**
 * Cloud profiles (server/modules/cloud-profiles): signing in, the projects of a person in step between
 * their computers, and their phones. Default OFF until its server is published: set
 * SPECRAILS_CLOUD_PROFILES="true" to turn it on, or SPECRAILS_CLOUD_URL to use another server
 * (development). With it off nothing is asked of the network and every project is a local one.
 */
export function isCloudProfilesEnabled(): boolean {
  return process.env.SPECRAILS_CLOUD_PROFILES === 'true' || (process.env.SPECRAILS_CLOUD_PROFILES !== 'false' && !!process.env.SPECRAILS_CLOUD_URL)
}
export function cloudProfilesServer(): string {
  return (process.env.SPECRAILS_CLOUD_URL || 'https://cloud.specrails.dev').replace(/\/+$/, '')
}
