import path from 'path'
import fs from 'fs'
import { bold, dim } from './output'
import { DEFAULT_PORT } from './args'



export function getVersion(): string {
  for (const rel of ['../package.json', '../../package.json']) {
    try {
      const pkgPath = path.join(__dirname, rel)
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string }
      if (typeof pkg.version === 'string') return pkg.version
    } catch {
      // try next
    }
  }
  return 'unknown'
}


export function printVersion(): void {
  process.stdout.write(`specrails-desktop v${getVersion()}\n`)
}


export function printHelp(): void {
  const version = getVersion()
  process.stdout.write(`
${bold(`specrails-desktop v${version}`)} — manage Specrails Desktop and connect MCP clients

Work starts in the app: a mission defines an Intent, saves it as a Spec, and an
agent builds it. From Claude Code, Codex or any MCP client, connect with
${dim('specrails-desktop mcp connect')} and drive Specrails through its tools.

${bold('Usage:')}
  specrails-desktop start|stop|status            Start, stop or check the server
  specrails-desktop add|remove <path>            Register or unregister a project
  specrails-desktop list                         List registered projects
  specrails-desktop --status                     Print the server's status and exit
  specrails-desktop mcp connect --client claude  Connect Claude Code or Codex (see: mcp help)
  specrails-desktop mcp doctor                   Diagnose the MCP connection, with fixes
  specrails-desktop --port <n>                   Override default port (${DEFAULT_PORT})
  specrails-desktop --version, -v                Print version and exit
  specrails-desktop --help, -h                   Show this help text
`.trimStart())
}
