import { createBuildTurnContext } from './modules/harness/runtime/build-turns'
import { createRailPorts, startRailSupervisor } from './modules/harness/runtime/rail-ports'
import { runningJob } from './modules/harness/runtime/running-jobs'
import { startChainMember, type ChainPorts } from './modules/harness/runtime/chain-build'
import { chainView } from './modules/harness/runtime/chain-service'
import { chainBranchName, freeBranchName, headOf, setAsideUncommitted } from './spec-chain-host'
import { defaultGitRunner } from './worktree-manager'
import { coreVerification } from './modules/harness/runtime/core-verification'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { buildStartDeps, readProjectChecks } from './project-router-tickets-build'
import { summarizeSpec, type SpecChange } from './modules/specs/runtime/spec-records'
import { specModelCallRecorder } from './spec-model-calls'
import { projectHomeDir } from './install-config-path'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { quotaResumeAt } from './modules/provider-quota/runtime/quota-reports'
import { readPrCiStatus, readPrMerged } from './modules/delivery/runtime/pr-ci/pr-ci-status'
import { defaultExec } from './modules/delivery/runtime/pr-publisher'
import { setHarnessConversationFacts, setHarnessSessionHost } from './modules/harness/runtime/harness-hosts'
import { personJoined } from './modules/harness/runtime/start-build'
import { installAppWorktreeProcessReaper, sweepSettledRunWorktrees } from './worktree-process-reaper'
import { configureCoreChildRegistry, reapOrphanedCoreChildren } from './util/core-child-process'
import { createDesktopUsageService } from './modules/subscription-usage/runtime/composition'
import { createDesktopQuotaStore } from './modules/provider-quota/runtime/composition'
import { bindRunAdmission, createDesktopRunAdmission } from './modules/capacity/runtime/composition'
import { createDesktopExecutionSlots } from './modules/execution-slots/runtime/composition'
import { applyExecutionSlotEnvForScope, bindExecutionSlots } from './modules/execution-slots/runtime/binding'
import { reportRateLimit } from './modules/provider-quota/runtime/quota-reports'
// Note: the pkg-binary native-addon hijacks (better_sqlite3.node, node-pty, pty.node)
// used to live here but had to move to an esbuild `banner.js` in scripts/build-sidecar.mjs
// so they run BEFORE esbuild's top-of-bundle `require('node-pty')` statement.
// See the banner in that script for the actual patches.

import http from 'http'
import path from 'path'
import fs from 'fs'
import express from 'express'
import type { Request, Response, NextFunction } from 'express'
import { WebSocketServer, WebSocket } from 'ws'
import type { WsMessage } from './types'
import { ProjectRegistry } from './project-registry'
import { createDesktopRouter } from './desktop-router'
import { API_VERSION, API_VERSION_HEADER, apiVersionHeader } from './api-version'
import { refreshDetection, getDetectedIdsSync } from './provider-detection'
import { installProcessFaultHandlers } from './process-fault-handlers'
import { setDetectedProvidersSupplier } from './provider-selection'
import { getDesktopSetting, getGlobalAllowSubagents, getGlobalSubagentRuntime, getRoleRouting, getSessionRenewal, setProjectProvidersMirror } from './desktop-db'
import { resolveSessionRenewal } from './shared/session-renewal-settings'
import { SessionRenewalCoordinator } from './modules/missions/runtime/session-renewal'
import { getProjectSettings } from './modules/project-settings/adapters/sqlite'
import { projectEnvFileSecretValues } from './worktree-env-files'
import { resolveSubagentPolicy } from './modules/agent-sessions'
import { runLegacyMigrationSweep } from './legacy-migration'
import { reseedStaleWorkspaces, isFrameworkAutoswapEnabled } from './framework-reseed'
import { createProjectRouter } from './project-router'
import { deleteMissionResourceHistory } from './project-router-mission-resources'
import { createDocsRouter } from './docs-router'
import {
  requireAuth,
  requireLoopback,
  hostValidationMiddleware,
  isAllowedHost,
  isLoopbackAddress,
  safeEqual,
  loadOrGenerateToken,
  tokenFromUpgradeRequest,
} from './auth'
import { shouldDeliverToSubscriber, parseSubscribeFrame } from './ws-routing'
import { getTerminalManager } from './modules/terminals/runtime/terminal-manager'
import { cleanupStaleShimDirs } from './terminal-shell-integration'
import { isBrowserCaptureEnabled } from './feature-flags'
import { startEventJournal } from './modules/events-journal'
import { MobileGateway, createMobileAdminRouter, getMobileEventBus } from './mobile'
import { McpServerManager, requireMcpAuth, createMcpAdminRouter, getMcpToken } from './mcp'
import { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { MissionCoreSessions } from './modules/missions/runtime/mission-core-sessions'
import { MissionConnectors } from './modules/missions/runtime/mission-connectors-discovery'
import { projectConnectorAllowList } from './modules/missions/runtime/mission-connectors'
import { agentCwdPath } from './modules/missions/runtime/agent-cwd-manager'
import { createDenialIngest, ensurePolicyHookScript, markInteractiveRunDirectory, startDenialSpool } from './modules/agent-policy'
import { createAgentRolesRouter, createSessionRoleResolver } from './modules/agent-roles'
import { UserEnvironmentCarrier, UserEnvironmentDetector, createUserEnvironmentRouter, readUserEnvironmentSetting, writeUserEnvironmentSetting } from './modules/user-environment'
import { resolveProjectExecution } from './workspace-resolution'
import { ensureBrowseTool } from './modules/browser/runtime/run-browse-tool'
import { resolveBundledChromiumExecutable } from './chromium-resolver'
import { createTurnContinuity, type TurnContinuity } from './modules/continuity'
import { createFileContinuityStore } from './modules/continuity/adapters/file-store'
import { registerContinuityRoutes } from './modules/continuity/adapters/http'
import { registerPowerRoutes } from './modules/power/adapters/http'
import { startPowerManagement, type PowerManagement } from './power-wiring'
import { createAgentConversation, getAgentConversation, getAgentMessage, setAgentConversationRoleRouting, setAgentMessageIntent } from './modules/agents/runtime/agent-store'
import { createInternalApi } from './internal-api'
import { promoteAgentProtocolFences } from './modules/missions/runtime/agent-fence-promotion'
import { agentRepositoryAccess } from './modules/repository-access/adapters/runtime'
import { createWorkspaceSetup, extractWorkspacePlanBlocks } from './modules/workspace-setup'
import { createAppWorkspacePort } from './modules/workspace-setup/adapters/app'
import { createWorkspacePlanRouter } from './modules/workspace-setup/adapters/http'
import { SessionHostRegistry } from './modules/agent-sessions/runtime/session-host-registry'
import { createSessionHostsRouter } from './modules/agent-sessions/adapters/http'
import { CoreHostLauncher } from './modules/agent-sessions/adapters/host-process'
import { coreSessionsAvailability } from './modules/agent-sessions/runtime/core-sessions-availability'
import { getAdapter, listAdapters } from './providers/registry'
import { providerEnvAllowlist } from './providers/runtime'
import { projectAgentSourceEnv } from './project-env'
import { revokeAgentCapability } from './mcp/agent-capability'
import { createAgentChatRouter, isAgentChatEnabled } from './modules/missions/runtime/agent-chat-router'
import { BlueprintChatManager } from './modules/builder/runtime/blueprint-chat-manager'
import { createBlueprintRouter } from './modules/builder/runtime/blueprint-router'
import { createBlueprintCommitRunner } from './modules/builder/runtime/blueprint-commit'
import { setAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import type { BrowserWsClient } from './modules/browser/runtime/browser-capture-manager'
import type { BrowserInputEvent } from './modules/browser/runtime/browser-capture-types'
import { isNavigableUrl } from './modules/browser/runtime/browser-playwright'
import { createTelemetryRouter } from './modules/accounting/runtime/telemetry-receiver'
import { HEADROOM_RELAY_PATH, HeadroomManager } from './headroom-manager'
import { createGlobalPluginsRouter } from './global-plugins-router'
import { createTapflowRuntime, tapflowDeviceWindows, type TapflowPlugin } from './modules/tapflow'
import { runCompactionForAll } from './modules/accounting/runtime/telemetry-compactor'
import { startCostBackfill } from './modules/accounting/runtime/cost-backfill'
import { setUsageBillingLookup } from './modules/accounting/runtime/mission-usage'
import { missionCostRebuildHooks } from './modules/missions/runtime/mission-session-projector'
import { FrameworkManager } from './framework-manager'
import { withFileLock } from './artifact-registry'
import { resolveStartupPath, augmentPathFromLoginShell, warmProjectLoginPath, augmentAuthEnvFromLoginShell, getPathDiagnostic, ensureWindowsBaseEnv } from './path-resolver'
import { getSetupPrerequisitesStatus } from './setup-prerequisites'
import { observeSyncWork, timedSync } from './util/sync-timing'
import { resolveServerPort } from './dev-ports'
import { apiNotFound } from './api-not-found'
import { beginAppProcessQuiescence } from './process-admission'
import { consumeHostControlToken, createHostControlRouter } from './host-control'
import { awaitBackgroundProcessesStopped, initializeBackgroundProcessPersistence, closeBackgroundProcessPersistence } from './transient-children'
// Side-effect import: registers every bundled ProviderAdapter (claude, codex,
// future providers) so `getAdapter`/`hasAdapter`/`listAdapters` are populated
// before any manager constructs a project context. See
// openspec/changes/add-multi-provider-support/specs/multi-provider-architecture/spec.md.
import './providers'
import { syncLocalAdapters } from './providers/local-adapter-registry'
import { loadRuntimeProviders } from './modules/agent-runtime/runtime/agent-runtime-settings'
import { resolveSpecrailsHome } from './util/specrails-home'
import { configureSharedRuntimePackageCache, scheduleSharedRuntimePackageCollection } from './modules/agent-runtime/runtime/agent-runtime-package-schedule'
import { acquireDataHomeLock, DataHomeInUseError } from './data-home-lock'
import { logRejection } from './util/log-rejection'
import { checkCoreCompat } from './core-compat'
import { createLogRing, captureProcessOutput } from './modules/diagnostics/runtime/log-ring'
import { createEventLoopProbe, operationTiming } from './modules/diagnostics/runtime/event-loop-probe'
import { createDiagnostics } from './modules/diagnostics/adapters/runtime'

// Recent server output for "Report a problem" (in memory, redacted on export),
// and the event-loop stall probe (one idle 1 s timer; sampling only while busy).
const serverLogRing = createLogRing()
captureProcessOutput(serverLogRing)
const eventLoopProbe = createEventLoopProbe()
eventLoopProbe.start()
// Measured server work outside HTTP handlers (fan-out, journal replay…) reports to the probe.
observeSyncWork((label, syncMs, endedAt) => eventLoopProbe.noteOperation(label, syncMs, endedAt))
// Local AI engines: every OpenAI-compatible connection in
// ~/.specrails/runtime-providers.json becomes a registered adapter BEFORE the
// first detection cycle (kill switch SPECRAILS_LOCAL_ENGINES=false ⇒ no-op).
try {
  const sync = syncLocalAdapters(loadRuntimeProviders())
  if (sync.registered.length) console.log(`[local-engines] registered: ${sync.registered.join(', ')}`)
} catch (err) {
  console.warn('[local-engines] could not load runtime provider connections (non-fatal):', (err as Error).message)
}

const hostControlToken = consumeHostControlToken()
const inheritedPathBeforeResolve = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean).length
// Backfill SystemRoot/ComSpec/etc into process.env BEFORE anything spawns, so a
// stripped GUI-launch sidecar env never breaks cmd.exe-mediated spawns (PTY,
// where-probes, .cmd shims). No-op on POSIX. Must precede resolveStartupPath().
ensureWindowsBaseEnv()
resolveStartupPath()

const TERMINAL_PANEL_ENABLED = process.env.SPECRAILS_TERMINAL_PANEL !== 'false'
const BROWSER_CAPTURE_ENABLED = isBrowserCaptureEnabled()

// Read package.json version once at startup
// eslint-disable-next-line @typescript-eslint/no-var-requires
const PKG_VERSION: string = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../package.json') as { version?: string }).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

// ─── Desktop app watchdog ─────────────────────────────────────────────────────

// When running as a Tauri sidecar, the parent Tauri process passes its PID via
// --parent-pid=<pid>. We poll every 3 seconds and exit if the parent is gone,
// preventing orphaned server processes after an app crash.
const parentPidArg = process.argv.find((a) => a.startsWith('--parent-pid='))
if (parentPidArg) {
  const parentPid = parseInt(parentPidArg.split('=')[1], 10)
  if (!isNaN(parentPid)) {
    // Poll at 1s (not 3s): on a self-update relaunch the Tauri host exits and the
    // freshly-launched instance needs port 4200 freed fast. The old 3s latency
    // raced the new instance's startup port check and produced "port already in
    // use". Faster detection + a graceful exit shrinks that window.
    const watchdog = setInterval(() => {
      try {
        // signal 0 = existence check only, does not actually send a signal
        process.kill(parentPid, 0)
      } catch {
        // Parent process is gone — shut down GRACEFULLY (tree-kill child rails,
        // PTYs, remove the PID file, release the port) instead of a bare
        // process.exit(0) that orphans children and leaks the PID file.
        clearInterval(watchdog)
        void shutdown()
      }
    }, 1000)
  }
}

// ─── Parse CLI args ───────────────────────────────────────────────────────────

const port = resolveServerPort(process.argv)

// ─── PID file management ──────────────────────────────────────────────────────

const PID_DIR = path.join(resolveSpecrailsHome(), '.specrails')
const PID_FILE = path.join(PID_DIR, 'manager.pid')

function writePidFile(): void {
  try {
    fs.mkdirSync(PID_DIR, { recursive: true })
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf-8')
  } catch {
    // Non-fatal
  }
}

// One server per data home: the installed app and `npm run dev:desktop` may
// share ~/.specrails, and two servers on the same databases would recover each
// other's running jobs. Taken before any database opens.
let releaseDataHomeLock = (): void => {}
try {
  releaseDataHomeLock = acquireDataHomeLock(PID_DIR, port)
} catch (error) {
  if (!(error instanceof DataHomeInUseError)) throw error
  console.error(`[error] ${error.message}.`)
  console.error('[error] Close that Specrails first, or start the development app with `npm run dev:desktop -- --isolated`.')
  process.exit(1)
}

// Core runtime/session children run in their own process group and are recorded
// while they run. Reap the ones a crashed previous server left before anything
// resumes: their pipes died with it, and a live orphan would hold its run's lease.
configureCoreChildRegistry(path.join(PID_DIR, 'core-children'))
{
  const reaped = reapOrphanedCoreChildren({ log: (line) => console.log(line) })
  if (reaped.length) console.log(`[core-children] startup sweep terminated ${reaped.length} orphaned Core process(es)`)
}

function removePidFile(): void {
  try {
    fs.unlinkSync(PID_FILE)
  } catch {
    // Non-fatal
  }
}

// ─── Express + WebSocket setup ────────────────────────────────────────────────

const app = express()

// Host-header validation (H-08) — first barrier, anti DNS-rebinding.
// Implementation in auth.ts (unit-tested there); index.ts is coverage-excluded.
app.use(hostValidationMiddleware)
// Names the request when its synchronous handler time causes an event-loop stall.
app.use(operationTiming(eventLoopProbe))

// ─── CORS — allow only localhost origins (CRIT-02) ────────────────────────────

// Tauri's desktop WebView exposes two different origin formats:
//   - macOS / Linux: tauri://localhost
//   - Windows WebView2: http://tauri.localhost (virtual-host mapping on the
//     custom scheme; shows up as a regular http origin from the fetch layer)
const ALLOWED_ORIGIN_PATTERN = /^(https?:\/\/(localhost|127\.0\.0\.1|tauri\.localhost)(:\d+)?|tauri:\/\/localhost)$/

function isAllowedBrowserOrigin(origin: string | undefined): boolean {
  return origin === undefined || ALLOWED_ORIGIN_PATTERN.test(origin)
}

function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers['origin']
  if (origin) {
    if (ALLOWED_ORIGIN_PATTERN.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Expose-Headers', API_VERSION_HEADER)
    } else {
      // Non-localhost origin — reject with 403
      res.status(403).json({ error: 'Forbidden: cross-origin requests not allowed' })
      return
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Desktop-Token')
  res.setHeader('Access-Control-Max-Age', '600')

  if (req.method === 'OPTIONS') {
    res.sendStatus(204)
    return
  }
  next()
}

app.use(corsMiddleware)
// Every /api response (desktop, project-scoped, auth failures, 404s) carries the
// API contract version. Mounted before any /api router so nothing bypasses it.
app.use('/api', apiVersionHeader)
app.use('/api/host', createHostControlRouter({ token: hostControlToken, onShutdown: shutdown }))

// Provider traffic uses the desktop listener as a stable relay. Mount before
// every body parser so large/streaming request bodies and Codex event streams
// pass through byte-for-byte; the relay verifies the connected Headroom backend
// owner before forwarding any credential-bearing headers or body bytes.
app.use(HEADROOM_RELAY_PATH, requireLoopback, (req, res) => {
  if (!_headroomManager) {
    res.status(503).json({ error: 'Headroom relay is not ready' })
    return
  }
  void _headroomManager.handleRelayRequest(req, res).catch(() => {
    if (!res.headersSent) res.status(502).json({ error: 'Headroom relay failed' })
    else res.destroy()
  })
})

// ─── Body size limit (MED-02) ─────────────────────────────────────────────────

// OTLP telemetry blobs can legitimately reach the BLOB_SIZE_CAP (10 MB); the 1mb
// global limit silently 413'd them and dropped telemetry. Parse /otlp with a
// 12mb limit FIRST — once it sets req._body the global parser below no-ops for
// these paths. (The actual /otlp router still requires loopback.)
app.use('/otlp', express.json({ limit: '12mb' }))

// ─── MCP streamable-HTTP transport (design D1) ───────────────────────────────
// Mounted BEFORE the global express.json so it claims `/api/mcp` with a larger
// body limit (req._body makes the global parser no-op for this path), and
// BEFORE `app.use('/api', requireAuth)` so it uses the SCOPED mcp token via
// requireMcpAuth rather than inheriting the all-powerful master token. The
// dispatcher delegates to the McpServerManager constructed during Super-mode
// bootstrap (lazily referenced — it exists by request time).
app.use(
  '/api/mcp',
  express.json({ limit: '4mb' }),
  requireLoopback,
  requireMcpAuth,
  (req, res) => {
    if (_mcpManager) {
      void _mcpManager.handleHttp(req, res).catch((err: unknown) => {
        console.error('[mcp] HTTP transport request failed:', err)
        if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null })
      })
      return
    }
    res.status(503).json({ jsonrpc: '2.0', error: { code: -32000, message: 'MCP transport not ready' }, id: null })
  },
)

app.use(express.json({ limit: '1mb' }))

const server = http.createServer(app)
const wsServerOptions = {
  noServer: true,
  // Cap inbound frame size (H-10). Shared by the main, terminal and browser WS
  // servers. Terminal/browser input frames (keystrokes, control JSON, pastes)
  // are tiny; 1 MB tolerates a large bracketed paste while bounding the memory
  // a single malicious frame can force the sidecar to buffer.
  maxPayload: 1024 * 1024,
  handleProtocols: (protocols: Set<string>) => {
    if (protocols.has('specrails-desktop')) return 'specrails-desktop'

    // Backward compatibility for clients that only offer the auth carrier.
    for (const protocol of protocols) {
      if (protocol.startsWith('desktop-token.')) return protocol
    }
    return false
  },
} satisfies ConstructorParameters<typeof WebSocketServer>[0]

const wss = new WebSocketServer(wsServerOptions)
const terminalWss = new WebSocketServer(wsServerOptions)
const browserWss = new WebSocketServer(wsServerOptions)

// ─── Per-connection WS state (H-09 / H-10) ────────────────────────────────────
//
// H-09: project isolation must be enforced SERVER-SIDE, not only client-side.
// Each connection may declare the project it is interested in via a
// `{ type: 'subscribe', projectId }` control frame; `broadcast` then routes a
// project-scoped message only to connections subscribed to that project (plus
// connections that have NOT declared a subscription — back-compat, they get
// everything exactly like before). App-level messages (no projectId) always go
// to everyone. The current web client does not send `subscribe`, so it keeps
// receiving everything and the existing client-side filter stays as a redundant
// second layer. The Mobile Gateway will subscribe per device, turning this into
// a hard authorization boundary instead of an opt-in optimization.
//
// H-10: skip sending to a client whose outbound buffer is already saturated so a
// single slow/stalled consumer can't make the sidecar buffer unboundedly.
interface WsConnState {
  subscribedProjectId: string | null
}
const clients = new Map<WebSocket, WsConnState>()

// 8 MB: a healthy client drains far faster than we produce; crossing this means
// the socket is stalled. Dropping an event is safe — clients reconcile via the
// REST polling paths — and far better than an unbounded memory leak.
const WS_BACKPRESSURE_LIMIT_BYTES = 8 * 1024 * 1024

const TERMINAL_WS_RE = /^\/ws\/terminal\/([0-9a-f-]+)$/i
const BROWSER_WS_RE = /^\/ws\/browser\/([0-9a-f-]+)$/i

function rejectUpgrade(socket: { write: (s: string) => void; destroy: () => void }, status: number, reason: string): void {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`)
  socket.destroy()
}

function authorizeUpgrade(request: http.IncomingMessage): 'ok' | 'forbidden' | 'unauthorized' {
  const origin = request.headers.origin
  if (!isAllowedBrowserOrigin(origin)) return 'forbidden'

  const provided = tokenFromUpgradeRequest(request)
  if (!provided || !safeEqual(provided, loadOrGenerateToken())) return 'unauthorized'

  return 'ok'
}

function broadcast(msg: WsMessage): void {
  timedSync('websocket broadcast', () => {
    const data = JSON.stringify(msg)
    // Project-scoped messages carry a projectId; app-level messages do not.
    const msgProjectId = (msg as { projectId?: string }).projectId
    for (const [client, state] of clients) {
      if (client.readyState !== WebSocket.OPEN) continue
      // H-09: route project-scoped messages only to matching/undeclared subscribers.
      if (!shouldDeliverToSubscriber(msgProjectId, state.subscribedProjectId)) continue
      // H-10: drop for a back-pressured client instead of growing its buffer.
      if (client.bufferedAmount > WS_BACKPRESSURE_LIMIT_BYTES) continue
      client.send(data)
    }
  })
  // Fan a copy to the Mobile Gateway's in-process bus (no-op when no phone is
  // attached). publish() swallows mobile-side errors so the main loop is safe.
  getMobileEventBus().publish(msg)
}

// ─── Health endpoint state (populated by the Super-mode bootstrap below) ─────

let _getProjectCount: () => number = () => 0
/** Captured by the Super-mode bootstrap block so graceful shutdown can tear down every
 *  project's spawners (rail/chat children) instead of orphaning them. */
/** When this server process started: the client lists runs paused by THIS restart. */
const SERVER_BOOTED_AT = new Date().toISOString()
let _usageService: ReturnType<typeof createDesktopUsageService> | null = null
/** The server-owned sleep assertion (modules/power); released on shutdown. */
let _power: PowerManagement | null = null
let _quotaStore: ReturnType<typeof createDesktopQuotaStore> | null = null
let _registry: ProjectRegistry | null = null
let _policyDenialSpool: { stop(): void } | null = null
let _continuity: TurnContinuity | null = null
/** The mobile companion gateway (off by default); torn down on shutdown. */
let _mobileGateway: MobileGateway | null = null
let _mcpManager: McpServerManager | null = null
let _agentChatManager: AgentChatManager | null = null
let _sessionHosts: SessionHostRegistry | null = null
let _blueprintChatManager: BlueprintChatManager | null = null
let _headroomManager: HeadroomManager | null = null
let _tapflowPlugin: TapflowPlugin | null = null

server.on('upgrade', (request, socket, head) => {
  const urlStr = request.url ?? '/'
  const pathOnly = urlStr.split('?')[0]
  if (pathOnly === HEADROOM_RELAY_PATH || pathOnly.startsWith(`${HEADROOM_RELAY_PATH}/`)) {
    if (!isLoopbackAddress(request.socket.remoteAddress) || !isAllowedHost(request.headers.host)) {
      return rejectUpgrade(socket, 403, 'Forbidden')
    }
    if (!_headroomManager) return rejectUpgrade(socket, 503, 'Service Unavailable')
    void _headroomManager.handleRelayUpgrade(request, socket, head).catch(() => socket.destroy())
    return
  }
  const auth = authorizeUpgrade(request)
  if (auth === 'forbidden') return rejectUpgrade(socket, 403, 'Forbidden')
  if (auth === 'unauthorized') return rejectUpgrade(socket, 401, 'Unauthorized')

  // Terminal PTY WebSocket endpoint: /ws/terminal/:id?projectId=...
  const termMatch = pathOnly.match(TERMINAL_WS_RE)
  if (termMatch) {
    if (!TERMINAL_PANEL_ENABLED) return rejectUpgrade(socket, 404, 'Not Found')
    let parsed: URL
    try { parsed = new URL(urlStr, 'http://localhost') } catch { return rejectUpgrade(socket, 400, 'Bad Request') }
    const projectId = parsed.searchParams.get('projectId')
    const sessionId = termMatch[1]
    const tm = getTerminalManager()
    const session = tm.getUnsafe(sessionId)
    if (!session) {
      // The session may have died right after POST /terminals returned (e.g. a
      // shell that failed to acquire a controlling tty). If we have a tombstone,
      // upgrade just long enough to tell the client WHY, then close — otherwise
      // the client sees a bare 404 and a silent dead terminal.
      if (projectId) {
        const tomb = tm.getTombstone(sessionId, projectId)
        if (tomb) {
          terminalWss.handleUpgrade(request, socket, head, (ws) => {
            try { ws.send(JSON.stringify({ type: 'exit', code: tomb.code, signal: tomb.signal, early: tomb.early })) } catch { /* ignore */ }
            try { ws.close(1000, tomb.early ? 'pty_exit_early' : 'pty_exit') } catch { /* ignore */ }
          })
          return
        }
      }
      return rejectUpgrade(socket, 404, 'Not Found')
    }
    if (!projectId || session.projectId !== projectId) return rejectUpgrade(socket, 403, 'Forbidden')
    terminalWss.handleUpgrade(request, socket, head, (ws) => {
      // BUG-MOBILE-07: throttle inbound control frames (PTY-tuned cap).
      applyPtyWsRateLimiting(ws)
      const meta = tm.attach(sessionId, ws)
      if (!meta) {
        // Lost the race: the pty exited between the getUnsafe check and attach.
        const tomb = tm.getTombstone(sessionId, projectId)
        if (tomb) {
          try { ws.send(JSON.stringify({ type: 'exit', code: tomb.code, signal: tomb.signal, early: tomb.early })) } catch { /* ignore */ }
        }
        try { ws.close(1000, tomb?.early ? 'pty_exit_early' : 'pty_exit') } catch { /* ignore */ }
        return
      }
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          tm.write(sessionId, data as Buffer)
          return
        }
        try {
          const txt = (data as Buffer).toString('utf8')
          const msg = JSON.parse(txt) as { type?: string; cols?: number; rows?: number; data?: string }
          if (msg?.type === 'resize' && typeof msg.cols === 'number' && typeof msg.rows === 'number') {
            tm.resize(sessionId, msg.cols, msg.rows)
          } else if (msg?.type === 'write' && typeof msg.data === 'string') {
            tm.write(sessionId, msg.data)
          }
        } catch { /* ignore malformed control */ }
      })
      ws.on('close', () => tm.detach(sessionId, ws))
      ws.on('error', () => tm.detach(sessionId, ws))
    })
    return
  }

  // Embedded-browser screencast WebSocket: /ws/browser/:id?projectId=...
  // Frames stream server→client as binary; client→server are JSON control
  // messages (input/navigate). Kept off the shared /ws so high-rate screencast
  // throughput can't starve the project event stream (mirrors the terminal WS).
  const browserMatch = pathOnly.match(BROWSER_WS_RE)
  if (browserMatch) {
    if (!BROWSER_CAPTURE_ENABLED) return rejectUpgrade(socket, 404, 'Not Found')
    let parsed: URL
    try { parsed = new URL(urlStr, 'http://localhost') } catch { return rejectUpgrade(socket, 400, 'Bad Request') }
    const projectId = parsed.searchParams.get('projectId')
    const sessionId = browserMatch[1]
    if (!projectId) return rejectUpgrade(socket, 400, 'Bad Request')
    const mgr = _registry?.getContext(projectId)?.browserCaptureManager
    const session = mgr?.getSession(sessionId)
    if (!mgr || !session) return rejectUpgrade(socket, 404, 'Not Found')
    browserWss.handleUpgrade(request, socket, head, (ws) => {
      // BUG-MOBILE-07: throttle inbound control frames (PTY-tuned cap).
      applyPtyWsRateLimiting(ws)
      const client = ws as unknown as BrowserWsClient
      void mgr.attach(sessionId, client).then((meta) => {
        if (!meta) {
          // Session died between the upgrade check and attach — tell the client
          // explicitly instead of leaving a silent, frame-less socket open.
          try { ws.close(1000, 'session_closed') } catch { /* ignore */ }
        }
      }).catch(logRejection('browser session attach'))
      ws.on('message', (data, isBinary) => {
        if (isBinary) return // browser inbound is JSON control only
        try {
          const msg = JSON.parse((data as Buffer).toString('utf8')) as
            | { type: 'input'; event: BrowserInputEvent }
            | { type: 'navigate'; action?: 'goto' | 'back' | 'forward' | 'reload'; url?: string }
            | { type: 'probe'; x: number; y: number }
          if (msg.type === 'input' && msg.event) {
            void mgr.handleInput(sessionId, msg.event).catch(logRejection('browser input'))
          } else if (msg.type === 'navigate') {
            // BUG-BROWSER-01: scheme-allowlist + SSRF guard for the WS navigate
            // path (mirrors REST /navigate). Only `goto` carries a user URL; the
            // history actions (back/forward/reload) replay already-vetted state.
            const action = msg.action ?? 'goto'
            if (action !== 'goto' || (typeof msg.url === 'string' && isNavigableUrl(msg.url))) {
              void mgr.navigate(sessionId, action, msg.url).catch(logRejection('browser navigate'))
            }
          } else if (msg.type === 'probe' && Number.isFinite(msg.x) && Number.isFinite(msg.y) && msg.x >= 0 && msg.y >= 0) {
            // Hover-to-select: resolve the element under the cursor and reply with
            // its rect so the client can draw a highlight box.
            void mgr.probeElement(sessionId, { x: msg.x, y: msg.y }).then((probe) => {
              try { ws.send(JSON.stringify({ type: 'hover', rect: probe?.rect ?? null, selector: probe?.selector ?? null, path: probe?.path ?? null })) } catch { /* drop */ }
            }).catch(logRejection('browser element probe'))
          }
        } catch { /* ignore malformed control */ }
      })
      ws.on('close', () => mgr.detach(sessionId, client))
      ws.on('error', () => mgr.detach(sessionId, client))
    })
    return
  }

  // Default: main event WebSocket.
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request)
  })
})

// ─── Docs portal (available in all modes) ────────────────────────────────────

// Loopback-only (H-04): docs are unauthenticated by design (no token needed to
// read them), so a loopback guard is the only thing standing between them and
// the network the day the bind changes.
app.use('/api/docs', requireLoopback, createDocsRouter())

// ─── Auth — protect all /api/* except /api/health and /api/token ─────────────
// (CRIT-01) Token is served publicly so the local client can bootstrap itself.

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: PKG_VERSION,
    apiVersion: API_VERSION,
    uptime: Math.floor(process.uptime()),
    projects: _getProjectCount(),
    // Registered projects whose context has not loaded yet (background warm-up).
    projectsWarming: _registry?.warmupStatus().pending ?? 0,
    mode: 'super',
  })
})

// Loopback-only (H-03): this is the most sensitive endpoint — it hands out the
// master token, which grants terminals/spawn/fs/admin. It must stay public (no
// token) so the local client can bootstrap. Two complementary guards protect it:
// `requireLoopback` rejects a non-local PEER (matters if the bind ever changes
// from 127.0.0.1), and the Host-header guard above rejects DNS-rebinding (where
// the peer IS loopback — the victim's own browser — but the Host is the
// attacker's domain). Neither alone is sufficient; together they close both.
app.get('/api/token', requireLoopback, (_req, res) => {
  res.json({ token: loadOrGenerateToken() })
})

// Tapflow device windows open here with a single-use ticket the authenticated API issued (a native
// window's navigation carries no bearer): sign in to Tapflow, set its cookie, redirect to the device.
app.get('/tapflow-window/:ticket', requireLoopback, (req, res) => { void tapflowDeviceWindows().handler(req, res) })

app.use('/api', requireAuth)

/** Env values of the projects whose `worktreeEnvFiles` setting is on (bounded reads, never cached). */
function optedInEnvFileValues(): string[] {
  const values: string[] = []
  for (const row of _registry?.listProjects() ?? []) {
    try {
      const context = _registry!.getContext(row.id)
      if (context) values.push(...projectEnvFileSecretValues(context.project, getProjectSettings(context.db).worktreeEnvFiles))
    } catch { /* an unreadable project adds nothing */ }
  }
  return values
}

// Crash notices, stall snapshot and the local "Report a problem" ZIP.
app.use('/api/diagnostics', createDiagnostics({
  logRing: serverLogRing,
  probe: eventLoopProbe,
  // Plus the env values of projects that copy their env files into runs (they can reach run logs).
  knownSecrets: () => [loadOrGenerateToken(), hostControlToken, getMcpToken(), ...optedInEnvFileValues()],
  versions: async () => {
    const compat = await checkCoreCompat().catch(() => null)
    return { app: compat?.desktopVersion ?? PKG_VERSION, core: compat?.coreVersion ?? null, api: API_VERSION, contractSchema: compat?.contractSchemaVersion ?? null }
  },
  desktopDb: () => _registry?.desktopDb,
  projectCount: () => _registry?.listProjects().length ?? 0,
}).router)

// ─── WebSocket rate limiting helper (LOW-03) ──────────────────────────────────

const WS_MAX_MESSAGES_PER_MINUTE = 120
const WS_MAX_MESSAGE_BYTES = 65_536 // 64 KB

// PTY/screencast control sockets (terminal keystrokes, browser input/probe
// frames) legitimately send far more small messages than the project event
// stream, so they get a higher per-minute cap while keeping a per-message byte
// cap and an absolute ceiling that still stops a tight flood loop (BUG-MOBILE-07).
const WS_PTY_MAX_MESSAGES_PER_MINUTE = 6000
const WS_PTY_MAX_MESSAGE_BYTES = 256 * 1024 // 256 KB (a paste / large resize burst)

function applyWsRateLimitingWith(ws: WebSocket, maxPerMinute: number, maxBytes: number): void {
  let messageCount = 0
  const resetTimer = setInterval(() => { messageCount = 0 }, 60_000)

  ws.on('message', (data: Buffer | string) => {
    const size = typeof data === 'string' ? Buffer.byteLength(data) : (data as Buffer).byteLength

    if (size > maxBytes) {
      ws.close(1009, 'Message too large')
      return
    }

    messageCount++
    if (messageCount > maxPerMinute) {
      ws.close(1008, 'Rate limit exceeded')
    }
  })

  ws.on('close', () => {
    clearInterval(resetTimer)
  })
}

function applyWsRateLimiting(ws: WebSocket): void {
  applyWsRateLimitingWith(ws, WS_MAX_MESSAGES_PER_MINUTE, WS_MAX_MESSAGE_BYTES)
}

/** PTY-tuned limiter for the terminal / browser control sockets. */
function applyPtyWsRateLimiting(ws: WebSocket): void {
  applyWsRateLimitingWith(ws, WS_PTY_MAX_MESSAGES_PER_MINUTE, WS_PTY_MAX_MESSAGE_BYTES)
}

// ─── Super-mode bootstrap ─────────────────────────────────────────────────────

// Launches retain Core once per build in the app's own cache instead of copying
// the package (~16k files) into every run's worktree on the event loop. Set
// before any registry work so a resume after restart resolves the same pins.
configureSharedRuntimePackageCache(path.join(resolveSpecrailsHome(), '.specrails', 'runtime-packages'))

{
  const registry = new ProjectRegistry(broadcast, undefined, port)
  try {
    initializeBackgroundProcessPersistence(path.join(path.dirname(registry.desktopDb.name), 'background-processes.sqlite'))
  } catch (error) {
    // A log-store failure must not take mission chat or the project catalog
    // offline. New background launches report the persistence error directly.
    console.error('[background-process] persistent history unavailable:', error)
  }
  // MCP v2 event journal: records state transitions from the broadcast bus so
  // `specrails_wait` can block instead of polling (server/modules/events-journal).
  startEventJournal(registry.desktopDb, getMobileEventBus())
  // Projects load in the background (most recently used first) so the server
  // listens at once; a project that is asked for before its turn loads on demand.
  const warmupStarted = Date.now()
  void registry.startWarmup().then(() => {
    const { loaded } = registry.warmupStatus()
    console.log(`[project-registry] ${loaded} project(s) loaded in ${Date.now() - warmupStarted} ms`)
  }).catch(logRejection('project warm-up'))
  _registry = registry
  // The shared launch cache keeps the current and recent Core builds and every one a
  // run's pin still names; older builds are collected off the startup path.
  scheduleSharedRuntimePackageCollection({ projectsRoot: path.join(resolveSpecrailsHome(), '.specrails', 'projects'), pipelineRoots: () => registry.listProjects().map(project => path.join(project.path, '.specrails', 'pipeline')) })
  // Leftover test/preview servers of settled runs are reaped by worktree path.
  installAppWorktreeProcessReaper(registry)
  _getProjectCount = () => registry.listProjects().length

  // ─── Bundled framework update channel (Phase 6) ─────────────────────────────
  // After the registry + projects have loaded, run a single framework
  // version-check. On FIRST run it materializes the bundled framework to
  // `~/.specrails/framework/<version>/` + points `current`; POST-UPDATE (a new
  // app version ships a newer bundled core) it materializes the new version
  // side-by-side and atomically swaps `current` → every workspace that links
  // `current/...` jumps to it with no per-workspace work. The whole
  // materialize+swap runs under the SAME registry file-lock that serialises
  // artifact resolution, so a concurrently-spawning rail never observes a
  // half-swapped `current` (a rail that already resolved `current` keeps its
  // resolved framework — the atomic swap doesn't disturb open handles). No-op
  // (graceful) when no bundled core is present — every project falls back to
  // the legacy npx path. The `framework.updated` WS event is app-level (no
  // projectId); the client WS layer ignores unknown message types.
  try {
    const framework = new FrameworkManager({
      // `framework.updated` is app-level (no projectId) and not a member of the
      // WsMessage union; cast at this single boundary.
      broadcast: (msg) => broadcast(msg as unknown as WsMessage),
    })
    // Kill switch (framework-auto-update spec): SPECRAILS_FRAMEWORK_AUTOSWAP=false
    // restores the manual-only flow (GlobalSettings "check now").
    if (framework.isAvailable() && isFrameworkAutoswapEnabled()) {
      const providers = registry.installedProvidersUnion()
      const check = withFileLock(undefined, () => framework.versionCheck(providers))
      // Post-swap re-seed: refresh COPIED workspace files (instruction files,
      // Windows copy-fallback, Kimi skill links) for every workspace whose
      // recorded framework version ≠ current — also repairs missed swaps.
      void registry.whenWarm().then(() => {
        const reseedProjects = registry.listContexts().map((c) => ({
          id: c.project.id,
          slug: c.project.slug,
          path: c.project.path,
        }))
        return reseedStaleWorkspaces(reseedProjects, check.version)
      }).catch(logRejection('framework workspace reseed'))
    }
  } catch (err) {
    console.error('[framework-manager] startup versionCheck failed (non-fatal):', err)
  }

  // OTLP/JSON receiver — INTENTIONALLY UNAUTHENTICATED (H-01/H-02). The spawned
  // claude/codex CLIs post telemetry here with no auth header (queue-manager sets
  // OTEL_EXPORTER_OTLP_ENDPOINT but no OTEL_EXPORTER_OTLP_HEADERS), so it cannot
  // be put behind requireAuth. It is also NOT covered by `app.use('/api', ...)`
  // — that middleware is path-scoped to /api, and /otlp is a sibling path (the
  // old comment here claiming otherwise was wrong). It is protected instead by
  // `requireLoopback` (children always connect via 127.0.0.1) + the loopback bind.
  app.use('/otlp', requireLoopback, createTelemetryRouter(registry))

  // Run telemetry compaction at startup after registry is hydrated
  registry.whenWarm().then(() => runCompactionForAll(registry)).catch((err) => {
    console.error('[telemetry-compactor] startup compaction error:', err)
  })

  // Cost attribution of Core turns an older Desktop projected: rebuilt from the session journals, in the
  // background (slices of a few ms, lowest priority) after the warm-up (server/modules/accounting).
  void registry.whenWarm().then(() => { startCostBackfill(registry.desktopDb, missionCostRebuildHooks) }).catch(logRejection('cost attribution rebuild'))

  // ─── App-level provider detection (global-core-zero-friction) ───────────────
  // Providers are a machine property: one detection snapshot feeds
  // provider-selection (per-invocation validation) and desktop-db's project-row
  // mirror (`providers` reads as the detected set). Startup is a refresh
  // trigger; window-focus and project-add refreshes ride the REST route.
  setDetectedProvidersSupplier(getDetectedIdsSync)
  setProjectProvidersMirror(getDetectedIdsSync)
  // Deferred past module evaluation so the CLI probes (now async child
  // processes) start after `listen` is queued; requests that arrive first
  // await the same in-flight cycle via getDetectionSnapshot's coalescing.
  setImmediate(() => { void refreshDetection()
    .then(({ snapshot }) => {
      // ─── Forced legacy migration (global-core-zero-friction) ────────────────
      // After the first detection lands, migrate repo-resident core installs to
      // the relocated workspace in the background — serialized, fail-open,
      // journaled. Kill switch: SPECRAILS_LEGACY_MIGRATION=false.
      void registry.whenWarm().then(() => {
        const projects = registry.listContexts().map((c) => ({
          id: c.project.id,
          slug: c.project.slug,
          path: c.project.path,
        }))
        return runLegacyMigrationSweep(projects, { providers: snapshot.detected })
      }).catch(logRejection('legacy migration sweep'))
    })
    .catch((err) => {
      console.error('[provider-detection] startup detection failed (non-fatal):', err)
    }) })

  // ─── Mobile companion gateway (off by default; boot if previously enabled) ──
  // Second HTTPS+WSS listener in THIS process; the main server stays loopback.
  // The control plane is desktop-only: loopback + (via /api below) requireAuth.
  // Mounted before the /api desktop router so its sub-path is unambiguous.
  const mobileGateway = new MobileGateway({ desktopDb: registry.desktopDb, broadcast })
  _mobileGateway = mobileGateway
  app.use('/api/mobile', requireLoopback, createMobileAdminRouter({
    gateway: mobileGateway,
    desktopDb: registry.desktopDb,
    broadcast,
  }))
  if (mobileGateway.isEnabledSetting()) {
    mobileGateway.start().catch((err) => console.error('[mobile-gateway] boot start failed:', err))
  }

  // ─── Embedded MCP server (the /api/mcp transport mounted above) ─────────────
  const mcpManager = new McpServerManager({ registry, broadcast, desktopPort: port, version: PKG_VERSION })
  _mcpManager = mcpManager
  // The paired phone decides through the same MCP v2 surface (server/mobile/mobile-mcp.ts).
  mobileGateway.setMcpCall((deviceId, tool, args) => mcpManager.callForDevice(deviceId, tool, args))
  // Loopback + master-token control plane for the Settings ▸ MCP panel.
  app.use('/api/mcp-admin', requireLoopback, createMcpAdminRouter({
    manager: mcpManager,
    desktopDb: registry.desktopDb,
    desktopPort: port,
    broadcast,
  }))
  if (mcpManager.isEnabledSetting()) {
    // MCP is on by default, so mint + persist the scoped token at boot: the
    // stdio bridge reads ~/.specrails/mcp.token locally, and on a fresh install
    // nothing else would have written it until Settings ▸ MCP was opened.
    try {
      getMcpToken()
    } catch (err) {
      console.warn('[mcp] could not prepare the scoped token at boot:', err)
    }
    mcpManager.start().catch((err) => console.error('[mcp] boot start failed:', err))
  }

  // ─── App-global agent chat (drives the app via its own MCP) ────────────────
  const headroomManager = new HeadroomManager(registry.desktopDb, broadcast, () =>
    registry.installedProvidersUnion().filter((provider): provider is 'codex' | 'claude' =>
      provider === 'codex' || provider === 'claude',
    ),
    { relayOrigin: `http://127.0.0.1:${port}` },
  )
  _headroomManager = headroomManager
  // Tapflow (iOS Simulator / Android emulator): not installed and inactive by default; a service that was
  // active when the app stopped starts again.
  const tapflowPlugin = createTapflowRuntime({ db: registry.desktopDb, broadcast: (message) => broadcast(message as unknown as WsMessage) })
  _tapflowPlugin = tapflowPlugin
  tapflowPlugin.restoreOnBoot().catch((err) => console.error('[tapflow] boot start failed:', err))
  app.use('/api/global-plugins', createGlobalPluginsRouter(headroomManager, tapflowPlugin))
  headroomManager.startActiveProxyOnBoot().catch((err) => {
    console.error('[headroom] boot start failed:', err)
  })

  const agentChatManager = new AgentChatManager(broadcast, registry.desktopDb, port, registry)
  // provider-quota: continues the person scheduled at a usage-limit reset survive restarts.
  agentChatManager.restoreLimitContinues()
  _agentChatManager = agentChatManager
  // "Connectors in missions": each provider's own user-scope servers and account
  // connectors, on by default; the app-wide deny-list turns them off per turn.
  // Claude's account connectors are probed (`claude mcp list`) only when Settings asks.
  const missionConnectors = new MissionConnectors({
    db: registry.desktopDb,
    // Project setting `agentMcpServers` (default `app`: the app-wide list, as before).
    projectServers: (projectId) => {
      const context = registry.getContext(projectId)
      return context ? projectConnectorAllowList(getProjectSettings(context.db).agentMcpServers) : null
    },
  })
  agentChatManager.setConnectors(missionConnectors)
  // The person's own provider setup (server/modules/user-environment): carried into
  // mission cwds and Intent worktrees when the provider's sessions start with
  // the user scope off (Claude), inventoried read-only for Settings and MCP.
  const userEnvironmentCarrier = new UserEnvironmentCarrier({
    provider: (providerId) => getAdapter(providerId),
    enabled: () => readUserEnvironmentSetting(registry.desktopDb).carry,
    log: (message) => console.warn(message),
  })
  agentChatManager.setUserEnvironment((providerId, cwd) => { userEnvironmentCarrier.missionCwd(providerId, cwd) })
  const userEnvironment = new UserEnvironmentDetector({
    providers: () => listAdapters(),
    carry: () => readUserEnvironmentSetting(registry.desktopDb).carry,
    // Servers the person turned off for Specrails: the app-wide deny-list, narrowed by a project's own list.
    offInSpecrails: (providerId, projectId) => {
      const disabled = new Set((missionConnectors.settings().disabled as Record<string, string[] | undefined>)[providerId] ?? [])
      const context = projectId ? registry.getContext(projectId) : undefined
      const only = context ? projectConnectorAllowList(getProjectSettings(context.db).agentMcpServers) : null
      return (name) => disabled.has(name) || (only !== null && !only.includes(name))
    },
    projectRoots: (projectId) => {
      const context = registry.getContext(projectId)
      if (!context) return null
      const execution = resolveProjectExecution(context.project)
      return [...new Set([context.project.path, ...(execution.relocated && execution.workspaceDir ? [execution.workspaceDir] : [])])]
    },
  })
  // Core agent sessions (core-agent-sessions-host): one supervised Core host per
  // project scope; missions use it when SPECRAILS_CORE_SESSIONS allows and the
  // selected Core advertises `sessions`. Otherwise missions keep legacy runners.
  // Provider quota (machine-wide): fed by Core sessions/runs, Desktop's own
  // streams and the subscription reader (composed below, resolved lazily).
  let quotaUsageService: ReturnType<typeof createDesktopUsageService> | null = null
  const quotaStore = createDesktopQuotaStore({
    desktopDb: registry.desktopDb,
    usage: () => quotaUsageService,
    announce: (message) => broadcast(message as unknown as WsMessage),
  })
  _quotaStore = quotaStore
  // Run admission (machine-wide): a rail run over this machine's capacity starts
  // queued and says what it waits for. SPECRAILS_RUN_ADMISSION=off starts every run at once.
  bindRunAdmission(createDesktopRunAdmission({ announce: (message) => broadcast(message as unknown as WsMessage) }))
  // Execution slots (machine-wide): the classes projects declare become Core's
  // declarations, PATH shims and a policy ledger, only when the selected Core
  // advertises `slots`. Live holders and queues go out as `slots.state`.
  const slotsService = createDesktopExecutionSlots({
    projects: () => registry.listProjects().flatMap((row) => {
      const context = registry.getContext(row.id)
      return context ? [{ id: row.id, slug: row.slug, name: row.name, db: context.db }] : []
    }),
    classesOf: (project) => getProjectSettings(project.db as Parameters<typeof getProjectSettings>[0]).executionSlots,
    broadcast: (message) => broadcast(message as unknown as WsMessage),
  })
  bindExecutionSlots(slotsService)
  void slotsService.start().catch((error) => console.error('[execution-slots] start failed:', error))
  const sessionHosts = new SessionHostRegistry({
    timed: timedSync,
    onRateLimit: ({ driver, rateLimit, at }) => { reportRateLimit(driver ?? 'claude', rateLimit, 'session', at) },
    launcher: new CoreHostLauncher({
      host: { name: 'specrails-desktop', version: process.env.npm_package_version ?? 'unknown' },
      // A project scope's host follows that project's agent environment mode
      // (Core may launch any configured provider, so every adapter's names pass).
      env: (scope) => {
        const row = registry.listProjects().find(item => item.slug === scope)
        const context = row ? registry.getContext(row.id) : undefined
        // Execution slots: a host outlives settings changes, so it gets the slot environment whenever
        // the Core supports slots (a class declared later then applies to its open sessions).
        return applyExecutionSlotEnvForScope(scope, projectAgentSourceEnv(context?.db, providerEnvAllowlist(listAdapters())), { always: true, label: 'missions' })
      },
    }),
    clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); timer.unref?.(); return { cancel: () => clearTimeout(timer) } } },
    onStatus: (scope, status, detail, code) => {
      console.log(`[agent-sessions] ${scope}: ${status}${detail ? ` (${detail})` : ''}`)
      // App-level event (no projectId): open missions show a notice when their scope degrades.
      broadcast({ type: 'agent_sessions_host', scope, status, detail: detail ?? null, code: code ?? null, timestamp: new Date().toISOString() } as unknown as WsMessage)
    },
  })
  // The harness runs its own agents (the reviewer of a Spec's work) through the same hosts.
  setHarnessSessionHost(sessionHosts)
  _sessionHosts = sessionHosts
  const projectAllowsSubagents = (projectId: string): boolean => {
    // A pinned project that is not loaded cannot vouch for sub-agents.
    const context = registry.getContext(projectId)
    return context ? getProjectSettings(context.db).allowSubagents : false
  }
  const missionCoreSessions = new MissionCoreSessions({
    db: registry.desktopDb,
    registry: sessionHosts,
    port,
    broadcast: (message) => broadcast(message as unknown as WsMessage),
    adapterFor: getAdapter,
    availability: () => coreSessionsAvailability(),
    projectKey: (projectId) => registry.getProjectRow(projectId)?.slug ?? null,
    revokeCapability: revokeAgentCapability,
    // "Allow sub-agents": the project setting decides; missions without a project use the app setting.
    subagentPolicy: (conversation) => resolveSubagentPolicy({
      surface: 'mission',
      projectAllows: conversation.pinned_project_id ? projectAllowsSubagents(conversation.pinned_project_id) : null,
      globalAllows: getGlobalAllowSubagents(registry.desktopDb),
    }),
    // "Run sub-agents with": the project's choice, or the app-wide one without a project.
    subagentRuntime: (conversation) => {
      if (!conversation.pinned_project_id) return getGlobalSubagentRuntime(registry.desktopDb)
      const context = registry.getContext(conversation.pinned_project_id)
      return context ? getProjectSettings(context.db).subagentRuntime : null
    },
    // Agent actions audit: mission tool calls land in the pinned project's log.
    agentAudit: (projectId) => registry.getContext(projectId)?.agentAudit?.recorder ?? null,
    // Autonomous missions keep their Intent working longer after the last user turn (mission-autonomy.ts).
    backgroundMaxMs: (conversation) => agentChatManager.autonomyBackgroundMaxMs(conversation),
    onPolicyDenial: (conversationId, denial) => agentChatManager.postPolicyDenialRow(conversationId, denial),
    connectors: (providerId, options) => missionConnectors.planFor(providerId, options),
  })
  agentChatManager.setCoreSessions(missionCoreSessions)
  agentChatManager.setSlotTurnContext((projectId) => slotsService.turnContext(projectId))
  agentChatManager.setAgentAudit((projectId) => registry.getContext(projectId)?.agentAudit?.recorder ?? null)
  // Restart continuity: turns the previous process left in flight become
  // resume offers (never replayed without the person); every new mission turn
  // leaves a durable marker until it settles.
  _continuity = createTurnContinuity({
    store: createFileContinuityStore(),
    mission: (conversationId) => {
      const conversation = getAgentConversation(registry.desktopDb, conversationId)
      if (!conversation || conversation.deleted_at) return null
      return { exists: true, archived: !!conversation.archivedAt, provider: conversation.provider, sessionId: conversation.session_id, turnActive: agentChatManager.isBusy(conversationId) }
    },
    runningRuns: () => registry.listContexts().flatMap((context) => {
      try {
        return (context.db.prepare("SELECT id FROM loop_runs WHERE status = 'running'").all() as Array<{ id: string }>).map((row) => ({ projectId: context.project.id, runId: row.id }))
      } catch { return [] }
    }),
    runStatus: (run) => {
      try {
        const row = registry.getContext(run.projectId)?.db.prepare('SELECT status FROM loop_runs WHERE id = ?').get(run.runId) as { status?: string } | undefined
        return row?.status ?? null
      } catch { return null }
    },
  })
  const interruptedTurns = _continuity.recoverAtStartup()
  if (interruptedTurns > 0) console.log(`[continuity] ${interruptedTurns} mission turn(s) were interrupted by the last stop; offering to resume them`)
  const continuity = _continuity
  agentChatManager.setTurnLifecycleObserver({
    started: (conversationId) => {
      const conversation = getAgentConversation(registry.desktopDb, conversationId)
      continuity.turnStarted(conversationId, { provider: conversation?.provider ?? null, sessionId: conversation?.session_id ?? null })
    },
    settled: (conversationId, state) => continuity.turnSettled(conversationId, state),
  })
  // In-turn agent policy: write the hook script now (worktrees and the mission
  // cwd reference it), then drain the hook's denial spool into the audit for
  // runs whose transport does not carry tool results.
  ensurePolicyHookScript()
  // Run browser tool ($SPECRAILS_BROWSE): install now with Playwright's own Chromium, then again
  // with the app's bundled Chromium once it is extracted (desktop mode only).
  ensureBrowseTool()
  void resolveBundledChromiumExecutable().then((chromium) => { if (chromium) ensureBrowseTool({ chromium }) }).catch(() => undefined)
  _policyDenialSpool = startDenialSpool({
    ingest: createDenialIngest({
      missionCwd: agentCwdPath,
      projects: () => registry.listContexts().map((context) => ({ db: context.db, audit: context.agentAudit })),
      realpath: (p) => { try { return fs.realpathSync(p) } catch { return p } },
    }),
  })
  // Intent mode: an active Intent turns a mission turn into an Intent session turn. Missions
  // see only this port; the Intent state lives in each project's database.
  // Session helper roles (agent-roles): mission override > project setting > app routing,
  // resolved inside the mission's own provider; materialised into the Intent worktree(s).
  const sessionRoles = createSessionRoleResolver({
    conversation: (conversationId) => getAgentConversation(registry.desktopDb, conversationId),
    provider: (providerId) => getAdapter(providerId),
    routing: () => getRoleRouting(registry.desktopDb),
    projectRoles: (projectId) => {
      const context = registry.getContext(projectId)
      return context ? getProjectSettings(context.db).agentRoles : null
    },
  })
  // A conversation that builds a Spec runs its turns in the Spec's own checkout, with the
  // permissions to write there; until then its agent only reads (server/modules/harness).
  const harnessEnv = (projectId: string): BuildEnv | null => {
    const context = registry.getContext(projectId)
    if (!context) return null
    return { projectHome: projectHomeDir(context.project.slug), ticketStorePath: resolveProjectTicketsPath({ slug: context.project.slug, path: context.project.path }), verification: coreVerification, projectChecks: () => readProjectChecks(context.project), noteModelCall: specModelCallRecorder(registry.desktopDb, context.project.id) }
  }
  const flowTurnContext = createBuildTurnContext({
    conversationProject: (conversationId) => getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id ?? null,
    envFor: harnessEnv,
    prepareTurn: ({ conversationId, turn }) => {
      const dirs = turn.worktrees?.length ? turn.worktrees.map((worktree) => worktree.path) : [turn.cwd]
      const providerId = getAgentConversation(registry.desktopDb, conversationId)?.provider
      for (const dir of dirs) {
        // The person's own setup, every turn (cheap, idempotent).
        if (providerId) userEnvironmentCarrier.worktree(providerId, dir)
        // A build is interactive work: the policy hook steers busy-waiting there.
        markInteractiveRunDirectory(dir, true)
      }
    },
  })
  agentChatManager.setFlowTurnContext(flowTurnContext)
  // The supervisor of the rails: Specs being built with nobody present. It keeps their agents
  // going and makes the rules of each Spec hold. A restart loses nothing: its next pass carries on.
  // Turns and time worked are the agent's own; the spend also counts what Specrails called for the Spec (its reviewer).
  const railTotals = registry.desktopDb.prepare("SELECT COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN 1 ELSE 0 END), 0) AS turns, COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN duration_ms ELSE 0 END), 0) AS worked, SUM(total_cost_usd) AS spent FROM agent_invocations WHERE conversation_id = ? AND started_at >= ? AND finished_at IS NOT NULL")
  const announceSpecChange = (projectId: string, change: SpecChange): void => {
    if (!registry.getContext(projectId)) return
    const timestamp = new Date().toISOString()
    if (change.cardChanged) broadcast({ type: 'ticket_updated', ticket: change.ticket, projectId, timestamp } as unknown as WsMessage)
    broadcast({ type: 'spec_record_updated', projectId, ticketId: change.record.id, summary: summarizeSpec(change.record), timestamp } as unknown as WsMessage)
  }
  const railPorts = createRailPorts({
    projects: () => registry.listContexts().flatMap((context) => { const env = harnessEnv(context.project.id); return env ? [{ projectId: context.project.id, path: context.project.path, env }] : [] }),
    conversationProvider: (conversationId) => getAgentConversation(registry.desktopDb, conversationId)?.provider ?? null,
    totals: (conversationId, since) => {
      const row = railTotals.get(conversationId, since) as { turns: number; worked: number; spent: number | null }
      return { turns: row.turns, workedMs: row.worked, spentUsd: row.spent }
    },
    busy: (conversationId) => agentChatManager.isBusy(conversationId),
    networkWaiting: (conversationId) => agentChatManager.networkWait(conversationId) !== null,
    quotaResumeAt,
    startTurn: (conversationId, text, key) => { void agentChatManager.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }).catch(logRejection('rail supervisor turn')) },
    abort: (conversationId) => { agentChatManager.abort(conversationId) },
    readCi: async (cwd, prUrl) => { const status = await readPrCiStatus(defaultExec, cwd, prUrl); return { state: status.state, failing: status.failing, headSha: status.headSha } },
    capacity: () => { const value = Number(getDesktopSetting(registry.desktopDb, 'harness_rail_capacity')); return Number.isInteger(value) && value > 0 ? value : 2 },
    readMerged: (cwd, prUrl) => readPrMerged(defaultExec, cwd, prUrl),
    changed: announceSpecChange,
    moved: (projectId, record) => {
      if (registry.getContext(projectId)) broadcast({ type: 'spec_record_updated', projectId, ticketId: record.id, summary: summarizeSpec(record), timestamp: new Date().toISOString() } as unknown as WsMessage)
    },
    // The same key the delivery route runs its work under (project-router-tickets-build.ts).
    delivering: (projectId, id) => runningJob(`${projectId}:${id}:deliver`) !== undefined,
  })
  // What a Spec has worked and spent is read the same way by whoever shows it.
  setHarnessConversationFacts(railPorts.conversation)
  // Chains: the Specs of one are started one after another, each when the one before it has finished.
  // Each gets a conversation of its own: a fresh agent that is given that Spec and nothing else.
  const chainPorts: ChainPorts = {
    projects: railPorts.projects,
    start: async (projectId, env, chain, record) => {
      const context = registry.getContext(projectId)
      if (!context) throw new Error('The project is not loaded.')
      const provider = chain.engine?.provider ?? (context.project as { provider?: string }).provider ?? 'claude'
      const started = await startChainMember(env, chain, record, {
        ...buildStartDeps(context, record.id, provider),
        head: (checkoutPath) => headOf(defaultGitRunner, checkoutPath),
        setAside: (checkout, label) => setAsideUncommitted(defaultGitRunner, checkout, label),
        branchFor: (named) => freeBranchName(defaultGitRunner, context.project.path, chainBranchName(named)),
        openConversation: (spec, engine) => {
          const conversation = createAgentConversation(registry.desktopDb, { provider, model: engine?.model ?? null, reasoningEffort: engine?.effort ?? null, pinnedProjectId: projectId, title: spec.title.slice(0, 200) || null })
          agentChatManager.notifyConversationCreated(conversation.id)
          return conversation.id
        },
      })
      for (const branch of started.setAside) console.info(`[harness] chain ${chain.id}: work nobody delivered was set aside in ${branch} before spec ${record.id} started`)
      return started.change
    },
    changed: announceSpecChange,
    moved: (projectId, chain) => {
      const env = harnessEnv(projectId)
      if (env) broadcast({ type: 'spec_chain_updated', projectId, chainId: chain.id, chain: chainView(env, chain), timestamp: new Date().toISOString() })
    },
    now: () => new Date(),
  }
  startRailSupervisor(railPorts, undefined, undefined, undefined, chainPorts)
  // Automatic session renewal at plan-step boundaries: an Intent session past its context
  // threshold continues in a fresh session (same worktree and branch) from a handoff. Plain
  // missions stay off. App value `sessionRenewal`, a project's override over it.
  agentChatManager.setSessionRenewal(new SessionRenewalCoordinator({
    db: registry.desktopDb,
    host: agentChatManager,
    settings: (conversationId, surface) => {
      const projectId = getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id ?? null
      const context = projectId ? registry.getContext(projectId) : undefined
      return resolveSessionRenewal({ surface, app: getSessionRenewal(registry.desktopDb), project: context ? getProjectSettings(context.db).sessionRenewal : null })
    },
    handoff: (conversationId, flowId) => flowTurnContext.handoff?.(conversationId, flowId) ?? Promise.resolve(null),
    onSpend: (projectId) => { if (projectId) agentChatManager.notifySpendingInvalidated(projectId) },
    broadcast: (message) => broadcast(message as unknown as WsMessage),
  }))
  registry.onSettingsChanged((scope) => { void missionCoreSessions.refreshSubagentPolicy(scope).catch(logRejection('mission subagent policy refresh')) })
  registry.onProjectRemoved(({ slug }) => { void sessionHosts.stop(slug).catch(logRejection('session host stop')) })
  // Publish the instance to the process-wide registry so the rails layer can
  // post PR-decision cards (safe-pr-review-flow). Left null when agent chat is
  // disabled — the rails callers are null-safe and simply skip the card.
  setAgentChatManager(isAgentChatEnabled() ? agentChatManager : null)
  // Before the agent router: `/api/agent/session-hosts` is not a conversation route.
  app.use('/api/agent/session-hosts', createSessionHostsRouter(sessionHosts))
  // Workspace plans (mission-workspace-plan): the person approves the agent's plan on its card and the
  // server sets the workspace up through the app's own routes (clone, projects, memberships, spec scope).
  app.use('/api/agent', createWorkspacePlanRouter({
    setup: createWorkspaceSetup(createAppWorkspacePort({
      desktopDb: registry.desktopDb,
      listProjects: () => registry.listProjects(),
      api: createInternalApi({ port }),
      access: agentRepositoryAccess(registry.desktopDb),
    })),
    message: (conversationId, messageId) => {
      const message = getAgentMessage(registry.desktopDb, messageId)
      return message && message.conversation_id === conversationId ? { role: message.role, content: message.content, intents: message.intents } : null
    },
    planBlocks: (content) => extractWorkspacePlanBlocks(promoteAgentProtocolFences(content)),
    recordAccepted: (messageId, proposalIndex, config) => setAgentMessageIntent(registry.desktopDb, messageId, {
      kind: 'workspace-plan', proposalIndex, status: 'accepted', at: new Date().toISOString(), config,
    }).ok,
  }))
  // A mission's effective helpers and its own override (before the conversation routes).
  app.use('/api/agent', createAgentRolesRouter({
    read: (conversationId) => {
      const roles = sessionRoles(conversationId)
      return roles ? { resolved: roles.resolved, override: roles.override } : null
    },
    save: (conversationId, override) => setAgentConversationRoleRouting(registry.desktopDb, conversationId, override),
  }))
  app.use('/api/agent', createAgentChatRouter({
    manager: agentChatManager, desktopDb: registry.desktopDb,
    // Somebody writes in a conversation whose Spec is on a rail: they are present now, and the supervisor stops pushing.
    onPersonMessage: (conversationId) => {
      const projectId = getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id
      const env = projectId ? harnessEnv(projectId) : null
      const change = projectId && env ? personJoined(env, conversationId) : undefined
      if (projectId && change) announceSpecChange(projectId, change)
    },
    onPermanentlyDeleted: (id) => {
      for (const context of registry.listContexts()) {
        try { deleteMissionResourceHistory(context, id) } catch (error) {
          console.error(`[mission-resources] cleanup failed for project ${context.project.id}; will retry on open:`, error)
        }
      }
    },
  }))

  // Project Builder day-0 chat + orchestrated commit (add-project-builder).
  // App-level like agent chat — a Builder conversation runs before any project
  // exists. Route-gated by SPECRAILS_PROJECT_BUILDER inside the router.
  const blueprintChatManager = new BlueprintChatManager(broadcast, registry.desktopDb)
  _blueprintChatManager = blueprintChatManager
  app.use('/api/blueprint', createBlueprintRouter({
    manager: blueprintChatManager,
    desktopDb: registry.desktopDb,
    runCommit: createBlueprintCommitRunner({ registry, broadcast }),
  }))

  // App-level routes. CRITICAL mount order: the desktop router is mounted at
  // '/api' BEFORE the project router below so its exact routes (e.g.
  // GET /api/projects, DELETE /api/projects/:id) are handled here, while
  // everything else under /api/projects/:projectId/* falls through to the
  // project router.
  const usageService = createDesktopUsageService({
    // A run-observed window refreshed a usage row: push it (the UI does not poll for it).
    onChange: () => broadcast({ type: 'subscription_usage.updated', snapshot: usageService.snapshot() } as unknown as WsMessage),
  })
  _usageService = usageService
  quotaUsageService = usageService
  // Intent cost: subscription-plan turns have no marginal cost.
  registry.setProviderBilling((provider) => usageService.resolveBilling(provider))
  setUsageBillingLookup((provider) => usageService.billing(provider))
  // Restart continuity (modules/continuity): resume offers and the update
  // restart's "is anything running?" check.
  const continuityRouter = express.Router()
  // What is running right now: the update restart asks it, and automatic Core updates wait for none.
  const activeWork = () => {
    const live = agentChatManager.activeTurns()
    const turning = new Set(live.turns.map((turn) => turn.conversationId))
    const background = live.sessions.filter((session) => session.liveSubagents > 0 && !turning.has(session.conversationId)).length
    let runs = 0
    for (const context of registry.listContexts()) {
      try {
        runs += (context.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'running'").get() as { n: number }).n
        runs += (context.db.prepare("SELECT COUNT(*) AS n FROM loop_runs WHERE status = 'running'").get() as { n: number }).n
      } catch { /* a project without those tables runs nothing */ }
    }
    return { missions: turning.size + background, runs }
  }
  registerContinuityRoutes(continuityRouter, {
    continuity,
    bootedAt: SERVER_BOOTED_AT,
    missionTitle: (conversationId) => getAgentConversation(registry.desktopDb, conversationId)?.title ?? null,
    activeWork,
  })
  // Keep the machine awake while work is active (modules/power): held by this process,
  // so it does not depend on a window being open.
  const power = startPowerManagement({
    desktopDb: registry.desktopDb,
    projects: () => registry.listContexts().map((context) => ({ slug: context.project.slug, db: context.db })),
    // Turns in flight (Desktop's or the agent's own), Core still working in the background.
    missionTurns: () => agentChatManager.keepAwakeMissions().working,
    // Autonomous missions with plan work left that may continue on their own (not on battery).
    missionResumes: () => agentChatManager.keepAwakeMissions().waiting,
  })
  _power = power
  registerPowerRoutes(continuityRouter, { power: power.controller })
  app.use('/api', continuityRouter)
  app.use('/api', createUserEnvironmentRouter({
    view: (projectId) => userEnvironment.view(projectId),
    knownProject: (projectId) => Boolean(registry.getContext(projectId)),
    save: (patch) => writeUserEnvironmentSetting(registry.desktopDb, patch),
  }))
  app.use('/api', createDesktopRouter(registry, broadcast, usageService, {
    missionConnectors,
    quotaStore,
    coreAutoUpdate: { busy: () => { const work = activeWork(); return work.missions + work.runs > 0 } },
  }))

  // Per-project routes under /api/projects/:projectId/*
  app.use('/api/projects', createProjectRouter(registry))

  // Return 410 Gone for the old per-project hook endpoint in Super mode
  app.post('/hooks/events', (_req, res) => {
    res.status(410).json({
      error: 'In Super mode, use /api/projects/:projectId/hooks/events',
    })
  })

  wss.on('connection', (ws: WebSocket) => {
    const state: WsConnState = { subscribedProjectId: null }
    clients.set(ws, state)
    applyWsRateLimiting(ws)

    // H-09: honor an optional `{ type: 'subscribe', projectId }` control frame so
    // a connection can scope itself to one project's events. Anything else on the
    // inbound channel is ignored (the main event WS is otherwise server→client).
    ws.on('message', (data: Buffer | string) => {
      const txt = typeof data === 'string' ? data : data.toString('utf8')
      const frame = parseSubscribeFrame(txt)
      if (frame.subscribe) state.subscribedProjectId = frame.projectId
    })

    // Send app state init
    const projects = registry.listProjects()
    ws.send(JSON.stringify({
      type: 'desktop.projects',
      projects,
      timestamp: new Date().toISOString(),
    }))

    ws.on('close', () => {
      clients.delete(ws)
    })
  })

}


// ─── Global async error handler ────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[unhandled error]', err)
  if (!res.headersSent) {
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ─── Serve built React client (production) ────────────────────────────────────

app.use(['/api', '/hooks'], apiNotFound)

const clientDist = path.resolve(__dirname, '../../client/dist')
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist))
  app.get(/^(?!\/api|\/hooks).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'))
  })
}

// ─── Start server ─────────────────────────────────────────────────────────────

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[error] Port ${port} is already in use. Is another manager instance running?`)
    console.error(`[error] Try stopping it first: specrails-desktop stop`)
    process.exit(1)
  }
  throw err
})

server.listen(port, '127.0.0.1', () => {
  console.log(`specrails web manager running on http://127.0.0.1:${port}`)
  writePidFile()
  // Milestone launch chains launch chunks over loopback REST, so a chain whose
  // chunk settled while the server was down can only replay once we listen.
  // Both wait for the background project warm-up so they cover every project.
  const registry = _registry
  if (registry) {
    void registry.whenWarm().then(() => {
      for (const ctx of registry.listContexts()) {
        void ctx.milestoneChains?.recoverOnStartup().catch((err: unknown) => {
          console.error(`[milestone-chain] startup recovery failed for ${ctx.project.id}:`, err)
        })
      }
      // Startup recovery: processes left in the worktrees of runs that settled before the restart.
      return sweepSettledRunWorktrees(registry).then((reaped) => {
        if (reaped > 0) console.log(`[worktree-reaper] startup sweep terminated ${reaped} leftover processes`)
      })
    }).catch(logRejection('worktree leftover sweep'))
  }
  // Sweep stale shell-integration shim directories left behind by previous runs.
  try {
    const removed = cleanupStaleShimDirs()
    if (removed > 0) console.log(`[terminal-shell-integration] cleaned ${removed} stale shim dirs`)
  } catch { /* best effort */ }
  void augmentPathFromLoginShell().then(() => {
    const diag = getPathDiagnostic()
    const augmented = diag.pathSegments.length - inheritedPathBeforeResolve
    const source = process.stdin.isTTY ? 'terminal' : 'gui'
    console.log(`[path-resolver] inherited=${inheritedPathBeforeResolve} augmented=${Math.max(0, augmented)} loginShell=${diag.loginShellStatus} source=${source}`)
    // Probe the setup prerequisites once PATH is complete (asynchronous child
    // processes, off the event loop), so Add Project and the install gate start
    // from a current status instead of probing on first use.
    void getSetupPrerequisitesStatus({ refresh: true }).catch(logRejection('setup prerequisites warm-up'))
  }).catch(logRejection('login-shell PATH augmentation'))
  // Recover provider auth env (e.g. GEMINI_API_KEY) from the user's login shell
  // so a GUI-launched server doesn't force gemini onto its macOS-Keychain OAuth
  // path. Independent of the PATH probe above (which is skipped when the bundle
  // is active). Fire-and-forget; never logs secret values.
  void augmentAuthEnvFromLoginShell().catch(logRejection('login-shell auth env augmentation'))
  // Project agents get the PATH Core verifies with (login shell first); resolve it before the first spawn.
  void warmProjectLoginPath().catch(logRejection('project login PATH warm-up'))
})

// ─── Clean shutdown ───────────────────────────────────────────────────────────

let shuttingDown = false
async function shutdown(exitCode = 0): Promise<void> {
  // Idempotent: the watchdog, SIGTERM and SIGINT can all race into here.
  if (shuttingDown) return
  shuttingDown = true
  // Close subprocess admission synchronously, before the first await. Existing
  // keep-alive/WebSocket handlers can still resume while teardown runs; they
  // must not create work after their owning managers have been disposed.
  beginAppProcessQuiescence()
  // Stamp in-flight mission turns with why the app stopped (quit / update)
  // BEFORE the teardown interrupts them.
  _continuity?.recordShutdown()
  eventLoopProbe.stop()
  // Headroom lifecycle commands use their own direct process spawner. Close
  // that admission now, but leave the proxy alive until provider owners drain.
  _headroomManager?.beginShutdown()
  removePidFile()
  releaseDataHomeLock()
  // Stop every provider owner independently. A failure in Mobile/MCP must not
  // skip Agent Chat, and Headroom must remain available until all routed AI
  // children have received their termination signal.
  await Promise.allSettled([
    Promise.resolve().then(() => _usageService?.dispose()),
    Promise.resolve().then(() => _power?.dispose()),
    Promise.resolve().then(() => _policyDenialSpool?.stop()),
    Promise.resolve().then(() => _quotaStore?.dispose()),
    Promise.resolve().then(() => bindRunAdmission(null)),
    Promise.resolve().then(() => bindExecutionSlots(null)),
    Promise.resolve().then(() => _registry?.shutdown()),
    Promise.resolve().then(() => getTerminalManager().shutdown()),
    Promise.resolve().then(() => _tapflowPlugin?.shutdown()),
    Promise.resolve().then(() => _mobileGateway?.stop()),
    Promise.resolve().then(() => _mcpManager?.stop()),
    Promise.resolve().then(() => _agentChatManager?.shutdown()),
    // Core session hosts record running work as interrupted and release their journals.
    Promise.resolve().then(() => _sessionHosts?.stopAll()),
    Promise.resolve().then(() => _blueprintChatManager?.shutdown()),
  ])
  // The shell can exit before its application descendants. Keep the event
  // loop alive for the owned-group escalation before server.close exits us.
  const remainingBackground = await awaitBackgroundProcessesStopped(6000)
  if (remainingBackground.length) console.error('[shutdown] background applications still alive after stop deadline:',
    remainingBackground.map(({ pid, processId, error }) => ({ pid, processId, error })))
  try { closeBackgroundProcessPersistence() }
  catch (error) { console.error('[shutdown] background process history could not be flushed:', error) }
  try {
    await _headroomManager?.shutdown()
  } catch { /* ignore */ }
  try { wss.close() } catch { /* ignore */ }
  try { terminalWss.close() } catch { /* ignore */ }
  try { browserWss.close() } catch { /* ignore */ }
  // Force-close lingering keep-alive / WebSocket sockets so server.close()'s
  // callback actually fires. The persistent /ws client connection and terminal
  // sockets would otherwise hold the server open, stalling the port release that
  // a relaunching desktop instance is waiting on. (Node 18.2+.)
  try {
    ;(server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.()
  } catch { /* ignore */ }
  // Hard-exit fallback in case server.close() still hangs.
  const forceExit = setTimeout(() => process.exit(exitCode), 3000)
  forceExit.unref?.()
  server.close(() => {
    clearTimeout(forceExit)
    process.exit(exitCode)
  })
}

process.on('SIGTERM', () => { void shutdown() })
process.on('SIGINT', () => { void shutdown() })
// unhandledRejection: log with context and keep serving; uncaughtException:
// log, then graceful shutdown with exit code 1 (policy: process-fault-handlers.ts).
installProcessFaultHandlers({ shutdown })
// Last-resort PID-file cleanup for paths that bypass shutdown() (hard crash,
// uncaught exception). 'exit' handlers must be synchronous.
process.on('exit', () => {
  try { _power?.dispose() } catch { /* the helper ends with this process anyway */ }
  try { fs.unlinkSync(PID_FILE) } catch { /* best effort */ }
  releaseDataHomeLock()
})
