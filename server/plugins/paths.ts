import path from 'path'

/** `<project>/.specrails/plugins/` — base directory for app-managed plugin state. */
export function pluginsDir(projectPath: string): string {
  return path.join(projectPath, '.specrails', 'plugins')
}

/** `<project>/.specrails/plugins/state.json` — per-project plugin registry. */
export function stateFilePath(projectPath: string): string {
  return path.join(pluginsDir(projectPath), 'state.json')
}

/** `<project>/.mcp.json` — Claude CLI MCP config (managed surgically by the app). */
export function mcpJsonPath(projectPath: string): string {
  return path.join(projectPath, '.mcp.json')
}
