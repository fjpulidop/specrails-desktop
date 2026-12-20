#!/usr/bin/env node
import { parseArgs, DEFAULT_PORT } from './args'
import { printVersion, printHelp } from './help'
import { handleStatus } from './status'
import { handleDesktop, desktopStart, desktopStop, desktopStatus, desktopAdd, desktopRemove, desktopList, desktopServerPath, isPortInUse, readPid, isProcessRunning, DESKTOP_PID_FILE, DESKTOP_LOG_FILE } from './desktop-control'
import { cliLog, cliError, ansi, dim, red, bold, dimCyan, cliPrefix, cliWarn, isTTY } from './output'
import { httpGet, httpPost, DETECTION_TIMEOUT_MS, HTTP_REQUEST_TIMEOUT_MS } from './desktop-client'
import { handleMcp } from './mcp-connect'
export {  } from './args'
export { parseArgs } from './args'
export { getVersion } from './help'
export { type DetectionResult } from './desktop-client'
export { detectWebManager } from './desktop-client'


// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const parsed = parseArgs(argv)

  if (parsed.mode === 'version') {
    printVersion()
    process.exit(0)
  }

  if (parsed.mode === 'help') {
    printHelp()
    process.exit(0)
  }

  if (parsed.mode === 'status') {
    const code = await handleStatus(parsed.port)
    process.exit(code)
  }

  if (parsed.mode === 'mcp') {
    const code = await handleMcp(parsed.subArgs, parsed.port)
    process.exit(code)
  }

  if (parsed.mode === 'desktop') {
    const code = await handleDesktop(parsed.subArgs, parsed.port)
    process.exit(code)
  }

  // Work starts in the app (a mission, a Spec): the CLI only manages the app and connects MCP clients.
  cliError(`unknown command "${parsed.token}". Run specrails-desktop --help.`)
  process.exit(1)
}


// Only run main() when this file is executed directly (not when imported in tests)
if (require.main === module) {
  main().catch((err: unknown) => {
    cliError((err as Error).message ?? String(err))
    process.exit(1)
  })
}


// ---------------------------------------------------------------------------
// Test-only exports — not part of the public API
// ---------------------------------------------------------------------------

export const _internal = {
  ansi, dim, red, bold, dimCyan, cliPrefix, cliLog, cliError, cliWarn,
  httpGet, httpPost, printVersion, printHelp,
  handleStatus, handleDesktop, handleMcp, desktopStart, desktopStop, desktopStatus, desktopAdd, desktopRemove, desktopList, desktopServerPath,
  isPortInUse, readPid, isProcessRunning, main,
  isTTY, DESKTOP_PID_FILE, DESKTOP_LOG_FILE, DEFAULT_PORT, DETECTION_TIMEOUT_MS, HTTP_REQUEST_TIMEOUT_MS,
}
