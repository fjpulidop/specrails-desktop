
export const FEATURE_TERMINAL_PANEL = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_TERMINAL_PANEL
  // Default ON. Opt-out by setting VITE_FEATURE_TERMINAL_PANEL=false.
  if (typeof override === 'string') return override !== 'false'
  return true
})()

export const FEATURE_CODE_EXPLORER = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_CODE_EXPLORER
  if (typeof override === 'string') return override !== 'false'
  return true
})()

/** Gates the Jira integration UI (settings section + spec badges). Default ON. */
export const FEATURE_JIRA = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_JIRA
  if (typeof override === 'string') return override !== 'false'
  return true
})()

/** Gates the MCP onboarding UI (Settings ▸ MCP panel + welcome hint). Default ON.
 *  The server still gates the actual MCP server behind the persisted `mcp_enabled`
 *  setting, so this flag only hides the explainer/toggle UI. */
export const FEATURE_MCP = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_MCP
  if (typeof override === 'string') return override !== 'false'
  return true
})()

/** Gates the global Agent Chat (floating Bot trigger + Cmd/Ctrl+K panel that
 *  operates the whole app via the Specrails MCP). Default ON; mirrors server
 *  SPECRAILS_AGENT_CHAT. Opt-out by setting VITE_FEATURE_AGENT_CHAT=false. */
export const FEATURE_AGENT_CHAT = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_AGENT_CHAT
  if (typeof override === 'string') return override !== 'false'
  return true
})()

/** Gates the full-screen Agent Mode (persisted uiMode: kanban|agent). When off,
 *  uiMode is pinned to 'kanban' and Kanban stays byte-identical. Default ON;
 *  kill path = VITE_FEATURE_AGENT_MODE=false. Requires FEATURE_AGENT_CHAT —
 *  Agent Mode rides the same conversation machinery (agent_* WS events), so
 *  killing agent chat also pins uiMode to 'kanban'. */
export const FEATURE_AGENT_MODE = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_AGENT_MODE
  const own = typeof override === 'string' ? override !== 'false' : true
  return FEATURE_AGENT_CHAT && own
})()

/** Gates the native embedded browser pane (Tauri child webview replacing the
 *  screencast WebViewModal experience inside the desktop app). Default ON.
 *  Kill switch VITE_FEATURE_NATIVE_BROWSER=false ⇒ screencast everywhere,
 *  byte-identical legacy. Outside Tauri the runtime probe already falls back. */
export const FEATURE_NATIVE_BROWSER = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_NATIVE_BROWSER
  if (typeof override === 'string') return override !== 'false'
  return true
})()

/**
 * Gates the local AI engines UI (Provider connections card: test connection,
 * discovered models, default model, rates). Default ON; set
 * VITE_FEATURE_LOCAL_ENGINES=false to render the legacy plain connection rows.
 * The server gates the engines themselves behind SPECRAILS_LOCAL_ENGINES.
 */
export const FEATURE_LOCAL_ENGINES = (() => {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  const override = env?.VITE_FEATURE_LOCAL_ENGINES
  if (typeof override === 'string') return override !== 'false'
  return true
})()

/** Function form so tests can mock the flag per case (`vi.mock` the module). */
export function isLocalEnginesEnabled(): boolean {
  return FEATURE_LOCAL_ENGINES
}

