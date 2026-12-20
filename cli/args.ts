



// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const DEFAULT_PORT = 4200


// ---------------------------------------------------------------------------
// Argument parser
// ---------------------------------------------------------------------------

type ParsedArgs =
  | { mode: 'help' }
  | { mode: 'version' }
  | { mode: 'status'; port: number }
  | { mode: 'desktop'; subArgs: string[]; port: number }
  | { mode: 'mcp'; subArgs: string[]; port: number }
  /** Anything else: the CLI manages the app and connects MCP clients; work starts in the app. */
  | { mode: 'unknown'; token: string }


export function parseArgs(argv: string[]): ParsedArgs {
  // argv is process.argv.slice(2)
  let port = DEFAULT_PORT
  const args = [...argv]

  // Extract --port <n> from any position
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && i + 1 < args.length) {
      const parsed = parseInt(args[i + 1], 10)
      if (!isNaN(parsed)) {
        port = parsed
      }
      args.splice(i, 2)
      i--
    }
  }

  if (args[0] === '--version' || args[0] === '-v') {
    return { mode: 'version' }
  }

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    return { mode: 'help' }
  }

  if (args[0] === '--status') {
    return { mode: 'status', port }
  }

  if (args[0] === 'mcp') {
    return { mode: 'mcp', subArgs: args.slice(1), port }
  }

  if (args[0] === 'desktop') {
    return { mode: 'desktop', subArgs: args.slice(1), port }
  }

  // Allow server-management subcommands directly without the 'desktop' prefix:
  //   specrails-desktop start  →  specrails-desktop desktop start
  //   specrails-desktop stop   →  specrails-desktop desktop stop
  //   specrails-desktop add    →  specrails-desktop desktop add
  //   etc.
  const DESKTOP_SUBCOMMANDS = new Set(['start', 'stop', 'status', 'add', 'remove', 'list'])
  if (DESKTOP_SUBCOMMANDS.has(args[0])) {
    return { mode: 'desktop', subArgs: args, port }
  }

  return { mode: 'unknown', token: args[0] }
}
