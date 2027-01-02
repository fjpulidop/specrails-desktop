import { createBuildTurnContext } from './modules/harness/runtime/build-turns'
import { createRailPorts, startRailSupervisor } from './modules/harness/runtime/rail-ports'
import { cancelJobs, isDelivering } from './modules/harness/runtime/running-jobs'
import { SpecRecordError, type SpecRecord } from './modules/specs/domain/spec-record'
import { startChainMember, type ChainPorts } from './modules/harness/runtime/chain-build'
import { chainEngineOf, chainNews } from './modules/harness/runtime/chain-service'
import { setUpCloudProfiles } from './cloud-profiles-setup'
import { cloudCallback } from './modules/cloud-profiles/adapters/http'
import { bindProjectOwnership, ownershipOf } from './modules/cloud-profiles/runtime/binding'
import type { CloudProfiles } from './modules/cloud-profiles/runtime/service'
import { SHORTEST_REST_MS, missionDeletedForGood } from './modules/cloud-profiles/runtime/mission-files'
import { chainBranchName, freeBranchName, headOf, setAsideUncommitted } from './spec-chain-host'
import { missionBuildBase } from './build-base'
import { tieDefining } from './defining-host'
import { defaultGitRunner } from './worktree-manager'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { goOnWithWhatTheySaid } from './person-acts-host'
import { buildEnvOf, buildStartDeps, buildingTitle, pullRequestsOf, repeatDelivery } from './project-router-tickets-build'
import { SPECRAILS } from './modules/specs/domain/spec-history'
import { decidedIn, type SpecChange } from './modules/specs/runtime/spec-records'
import { summaryOf } from './modules/harness/runtime/intent-shown'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { quotaResumeAt } from './modules/provider-quota/runtime/quota-reports'
import { readPrCiStatus, readPrLifecycle } from './modules/delivery/runtime/pr-ci/pr-ci-status'
import { defaultExec } from './modules/delivery/runtime/pr-publisher'
import { closePreparedCheckouts } from './modules/delivery/runtime/worktree-preparation-pool'
import { setHarnessConversationFacts, setHarnessGaps, setHarnessSessionHost } from './modules/harness/runtime/harness-hosts'
import { withDelivery } from './modules/harness/runtime/delivery-waiting'
import { buildOfConversation } from './modules/specs/runtime/spec-records'
import { personJoined } from './modules/harness/runtime/start-build'
import { readRailState } from './modules/harness/runtime/rail-supervisor'
import { readSpecRecord } from './modules/specs/runtime/spec-record-store'
import { createAwakeLog } from './modules/power/awake'
import { askedByPerson } from './asked-by-person'
import { engineTurnsOf, lastSaidIn, turnsOf, workedIn } from './engine-turns'
import { railWaitRow } from './modules/harness/runtime/rail-view'
import { railsAtWork, railsKeepingAwake } from './modules/harness/runtime/rails-at-work'
import { installAppWorktreeProcessReaper } from './worktree-process-reaper'
import { configureCoreChildRegistry, reapOrphanedCoreChildren } from './util/core-child-process'
import { createDesktopUsageService } from './modules/subscription-usage/runtime/composition'
import { createDesktopQuotaStore } from './modules/provider-quota/runtime/composition'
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
import { WebSocketServer, WebSocket } from 'ws'
import type { WsMessage } from './types'
import { ProjectRegistry } from './project-registry'
import { railCapacity } from './rail-places'
import { createDesktopRouter } from './desktop-router'
import { completeSampleProject } from './desktop-router-projects'
import { API_VERSION, apiVersionHeader } from './api-version'
import { refreshDetection, getDetectedIdsSync } from './provider-detection'
import { installProcessFaultHandlers } from './process-fault-handlers'
import { isProviderUsable, setDetectedProvidersSupplier } from './provider-selection'
import { getDesktopSetting, getGlobalAllowSubagents, getGlobalSubagentRuntime, getSessionRenewal, setDesktopSetting, setProjectProvidersMirror } from './desktop-db'
import { resolveSessionRenewal } from './shared/session-renewal-settings'
import { SessionRenewalCoordinator } from './modules/missions/runtime/session-renewal'
import { getProjectSettings } from './modules/project-settings/adapters/sqlite'
import { projectEnvFileSecretValues } from './worktree-env-files'
import { resolveSubagentPolicy } from './modules/agent-sessions'
import { runLegacyMigrationSweep } from './legacy-migration'
import { clearRetiredPlugins } from './retired-plugins'
import { createProjectRouter } from './project-router'
import { deleteMissionResourceHistory } from './project-router-mission-resources'
import { createDocsRouter } from './docs-router'
import {
  requireAuth,
  requireLoopback,
  hostValidationMiddleware,
  safeEqual,
  loadOrGenerateToken,
  tokenFromUpgradeRequest,
} from './auth'
import { endWithSockets, shouldDeliverToSubscriber, parseSubscribeFrame } from './ws-routing'
import { getTerminalManager } from './modules/terminals/runtime/terminal-manager'
import { cleanupStaleShimDirs } from './terminal-shell-integration'
import { isBrowserCaptureEnabled, isCloudProfilesEnabled } from './feature-flags'
import { startEventJournal } from './modules/events-journal'
import { MobileGateway, createMobileAdminRouter, getMobileEventBus } from './mobile'
import { McpServerManager, requireMcpAuth, createMcpAdminRouter, getMcpToken } from './mcp'
import { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { MissionCoreSessions } from './modules/missions/runtime/mission-core-sessions'
import { onBackgroundTurnEnded } from './modules/missions/runtime/mission-live'
import { currentPlanStep, onPlanChanged } from './modules/missions/runtime/mission-plan'
import { lastTurnFailure } from './modules/missions/runtime/last-turn-failure'
import { onPieceStored } from './modules/missions/runtime/turn-transcript'
import { MissionConnectors } from './modules/missions/runtime/mission-connectors-discovery'
import { projectConnectorAllowList } from './modules/missions/runtime/mission-connectors'
import { agentCwdPath } from './modules/missions/runtime/agent-cwd-manager'
import { appPorts, createDenialIngest, ensurePolicyHookScript, markInteractiveRunDirectory, startDenialSpool } from './modules/agent-policy'
import { UserEnvironmentCarrier, UserEnvironmentDetector, createUserEnvironmentRouter, readUserEnvironmentSetting, writeUserEnvironmentSetting } from './modules/user-environment'
import { resolveProjectExecution } from './workspace-resolution'
import { ensureBrowseTool } from './modules/browser/runtime/run-browse-tool'
import { resolveBundledChromiumExecutable } from './chromium-resolver'
import { createTurnContinuity, type TurnContinuity } from './modules/continuity'
import { createFileContinuityStore } from './modules/continuity/adapters/file-store'
import { registerContinuityRoutes } from './modules/continuity/adapters/http'
import { registerPowerRoutes } from './modules/power/adapters/http'
import { startPowerManagement, type PowerManagement } from './power-wiring'
import { specStateEffects } from './spec-state-effects'
import { branchStandings } from './spec-branch-merge'
import { putAwayPlanner } from './continued-mission'
import { createAgentConversation, getAgentConversation, getAgentMessage, setAgentMessageIntent, updateAgentConversation } from './modules/agents/runtime/agent-store'
import { createInternalApi } from './internal-api'
import { refuseWrongCaller } from './caller'
import { setUpSchedule } from './schedule-setup'
import { createSchedulePlanRouter } from './modules/schedule/adapters/plan-http'
import { computerNamed } from './schedule-elsewhere'
import { promoteAgentProtocolFences } from './modules/missions/runtime/agent-fence-promotion'
import { agentRepositoryAccess } from './modules/repository-access/adapters/runtime'
import { createWorkspaceSetup, extractWorkspacePlanBlocks, workspaceReadyNote } from './modules/workspace-setup'
import { createAppWorkspacePort } from './modules/workspace-setup/adapters/app'
import { createWorkspacePlanRouter } from './modules/workspace-setup/adapters/http'
import { SessionHostRegistry } from './modules/agent-sessions/runtime/session-host-registry'
import { createSessionHostsRouter } from './modules/agent-sessions/adapters/http'
import { CoreHostLauncher } from './modules/agent-sessions/adapters/host-process'
import { coreSessionsAvailability } from './modules/agent-sessions/runtime/core-sessions-availability'
import { getAdapter, listAdapters, isLocalAdapterId } from './providers/registry'
import { providerEnvAllowlist } from './providers/runtime'
import { projectAgentSourceEnv } from './project-env'
import { revokeAgentCapability } from './mcp/agent-capability'
import { createAgentChatRouter, isAgentChatEnabled } from './modules/missions/runtime/agent-chat-router'
import { bindMissionHomes } from './modules/agents/runtime/mission-home'
import { missionElsewhereGate } from './modules/missions/runtime/mission-elsewhere-gate'
import { setAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import type { BrowserWsClient } from './modules/browser/runtime/browser-capture-manager'
import type { BrowserInputEvent } from './modules/browser/runtime/browser-capture-types'
import { isNavigableUrl } from './modules/browser/runtime/browser-playwright'
import { startCostBackfill } from './modules/accounting/runtime/cost-backfill'
import { fillSearchIndex } from './modules/agents/runtime/search-index'
import { setUsageBillingLookup } from './modules/accounting/runtime/mission-usage'
import { missionCostRebuildHooks } from './modules/missions/runtime/mission-session-projector'
import { resolveStartupPath, augmentPathFromLoginShell, warmProjectLoginPath, augmentAuthEnvFromLoginShell, getPathDiagnostic, ensureWindowsBaseEnv } from './path-resolver'
import { getSetupPrerequisitesStatus } from './setup-prerequisites'
import { observeSyncWork, timedSync } from './util/sync-timing'
import { resolveServerPort } from './dev-ports'
import { appOrigins, developmentClientPort, isAppOrigin, neverFramed, onlyAppOrigins, withFramesOfItsOwn } from './local-origins'
import { apiNotFound } from './api-not-found'
import { beginAppProcessQuiescence } from './process-admission'
import { consumeHostControlToken, createHostControlRouter } from './host-control'
import { awaitBackgroundProcessesStopped, initializeBackgroundProcessPersistence, closeBackgroundProcessPersistence } from './transient-children'
// Side-effect import: registers every bundled ProviderAdapter (claude, codex,
// future providers) so `getAdapter`/`hasAdapter`/`listAdapters` are populated
// before any manager constructs a project context.
import './providers'
import { syncLocalAdapters } from './providers/local-adapter-registry'
import { loadRuntimeProviders } from './modules/agent-runtime/runtime/agent-runtime-settings'
import { resolveSpecrailsHome } from './util/specrails-home'
import { configureSharedRuntimePackageCache, scheduleSharedRuntimePackageCollection } from './modules/agent-runtime/runtime/agent-runtime-package-schedule'
import { acquireDataHomeLock, DataHomeInUseError } from './data-home-lock'
import { logRejection } from './util/log-rejection'
import { paced } from './util/paced'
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

// Only the app's own pages: the token is handed to whoever asks from one (server/local-origins.ts).
const pagesOfTheApp = appOrigins(port, developmentClientPort(process.env, __filename.endsWith('.ts')))
app.use(neverFramed)
app.use(onlyAppOrigins(pagesOfTheApp))
// Every /api response (desktop, project-scoped, auth failures, 404s) carries the
// API contract version. Mounted before any /api router so nothing bypasses it.
app.use('/api', apiVersionHeader)
app.use('/api/host', createHostControlRouter({ token: hostControlToken, onShutdown: shutdown }))

// ─── Body size limit (MED-02) ─────────────────────────────────────────────────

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

function hasToken(request: http.IncomingMessage): boolean {
  const provided = tokenFromUpgradeRequest(request)
  return !!provided && safeEqual(provided, loadOrGenerateToken())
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
/** Null with the feature switched off: every project is only on this computer. */
let _cloudProfiles: CloudProfiles | null = null

server.on('upgrade', (request, socket, head) => {
  if (!isAppOrigin(pagesOfTheApp, request.headers.origin)) return rejectUpgrade(socket, 403, 'Forbidden')
  const urlStr = request.url ?? '/'
  const pathOnly = urlStr.split('?')[0]
  if (!hasToken(request)) return rejectUpgrade(socket, 401, 'Unauthorized')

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

// Signing in to cloud profiles ends here: the browser carries no bearer, only the answer to an attempt this server started.
app.get('/api/cloud/callback', requireLoopback, (req, res) => { void cloudCallback(() => _cloudProfiles, () => (_registry && getDesktopSetting(_registry.desktopDb, 'ui_language')) ?? 'en')(req, res) })

app.use('/api', requireAuth)
app.use('/api', refuseWrongCaller)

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

  // Cost attribution of Core turns an older Desktop projected: rebuilt from the session journals, in the
  // background (slices of a few ms, lowest priority) after the warm-up (server/modules/accounting).
  void registry.whenWarm().then(() => { startCostBackfill(registry.desktopDb, missionCostRebuildHooks) }).catch(logRejection('cost attribution rebuild'))
  // What an earlier version left in the missions is put in the search index now, not before answering (server/modules/agents).
  void registry.whenWarm().then(() => fillSearchIndex(registry.desktopDb)).catch(logRejection('mission search index'))
  // The Specs of a sample project that an older Desktop created could not be built (server/modules/onboarding).
  void registry.whenWarm().then(() => completeSampleProject({ registry, broadcast })).catch(logRejection('sample project'))

  // What the plugins of an older Desktop left on this computer, once.
  void registry.whenWarm().then(() => clearRetiredPlugins({ db: registry.desktopDb, home: resolveSpecrailsHome(), projects: registry.listProjects() })).catch(logRejection('retired plugins'))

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
    .then(() => {
      // ─── Legacy migration (legacy-install-migration) ────────────────────────
      // After the first detection lands, move the data an older Specrails kept
      // inside a repository into the project's workspace, in the background —
      // serialized, fail-open, journaled. Nothing else in the repository is
      // touched. Kill switch: SPECRAILS_LEGACY_MIGRATION=false.
      void registry.whenWarm().then(() => {
        const projects = registry.listContexts().map((c) => ({
          id: c.project.id,
          slug: c.project.slug,
          path: c.project.path,
        }))
        return runLegacyMigrationSweep(projects)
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
  const mcpManager = new McpServerManager({ registry, broadcast, desktopPort: port, version: PKG_VERSION, computerName: () => mobileGateway.status().desktopName })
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
    folders: (conversationId) => agentChatManager.folders(conversationId),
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
    onPolicyDenial: (conversationId, denial) => agentChatManager.postPolicyDenialRow(conversationId, denial),
    connectors: (providerId, options) => missionConnectors.planFor(providerId, options),
  })
  agentChatManager.setCoreSessions(missionCoreSessions)
  agentChatManager.setSlotTurnContext((projectId) => slotsService.turnContext(projectId))
  agentChatManager.setBuildBase(async (projectId) => { const context = registry.getContext(projectId); return context ? missionBuildBase(context) : '' })
  agentChatManager.setAgentAudit((projectId) => registry.getContext(projectId)?.agentAudit?.recorder ?? null)
  // Restart continuity: turns the previous process left in flight become
  // resume offers (never replayed without the person); every new mission turn
  // leaves a durable marker until it settles.
  _continuity = createTurnContinuity({
    store: createFileContinuityStore(),
    mission: (conversationId) => {
      const conversation = getAgentConversation(registry.desktopDb, conversationId)
      // One that another computer goes on with is not resumed here.
      if (!conversation || conversation.deleted_at || conversation.elsewhere) return null
      return { exists: true, archived: !!conversation.archivedAt, provider: conversation.provider, sessionId: conversation.session_id, turnActive: agentChatManager.isBusy(conversationId) }
    },
  })
  const interruptedTurns = _continuity.recoverAtStartup()
  if (interruptedTurns > 0) console.log(`[continuity] ${interruptedTurns} mission turn(s) were interrupted by the last stop; offering to resume them`)
  const continuity = _continuity
  // In a cloud profile the other computers see how a build goes here: when a turn starts or ends, or its plan moves,
  // they are told now and not at the next round, every few seconds at most.
  const publish = (projectId: string): void => ownershipOf(projectId).publish()
  // What an agent has finished saying goes with its whole mission, which has to have rested by then.
  const tellOthers = paced(publish, 4_000), tellWhatWasSaid = paced(publish, SHORTEST_REST_MS + 1_000)
  const missionMoved = (conversationId: string, tell = tellOthers): void => {
    const projectId = isCloudProfilesEnabled() ? getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id : null
    if (projectId) tell(projectId)
  }
  onPieceStored((conversationId) => missionMoved(conversationId, tellWhatWasSaid))
  onPlanChanged(missionMoved)
  onBackgroundTurnEnded(missionMoved)
  agentChatManager.setTurnLifecycleObserver({
    started: (conversationId) => {
      missionMoved(conversationId)
      const conversation = getAgentConversation(registry.desktopDb, conversationId)
      continuity.turnStarted(conversationId, { provider: conversation?.provider ?? null, sessionId: conversation?.session_id ?? null })
      announceDelivery(conversationId, true)
    },
    settled: (conversationId, state) => { missionMoved(conversationId); defining.ended(conversationId, state === 'terminal'); continuity.turnSettled(conversationId, state); announceDelivery(conversationId, false) },
    takenBack: (conversationId) => defining.takenBack(conversationId),
  })
  // In-turn agent policy: write the hook script now (worktrees and the mission
  // cwd reference it), then drain the hook's denial spool into the audit for
  // runs whose transport does not carry tool results.
  ensurePolicyHookScript()
  // Run browser tool ($SPECRAILS_BROWSE): install now with Playwright's own Chromium, then again
  // with the app's bundled Chromium once it is extracted (desktop mode only).
  ensureBrowseTool({ appPorts: appPorts() })
  void resolveBundledChromiumExecutable().then((chromium) => { if (chromium) ensureBrowseTool({ chromium, appPorts: appPorts() }) }).catch(() => undefined)
  _policyDenialSpool = startDenialSpool({
    ingest: createDenialIngest({
      missionCwd: agentCwdPath,
      projects: () => registry.listContexts().map((context) => ({ db: context.db, audit: context.agentAudit })),
      realpath: (p) => { try { return fs.realpathSync(p) } catch { return p } },
    }),
  })
  // Intent mode: an active Intent turns a mission turn into an Intent session turn. Missions
  // see only this port; the Intent state lives in each project's database.
  // A conversation that builds a Spec runs its turns in the Spec's own checkout, with the
  // permissions to write there; until then its agent only reads (server/modules/harness).
  const harnessEnv = (projectId: string): BuildEnv | null => {
    const context = registry.getContext(projectId)
    if (!context) return null
    return buildEnvOf(context, resolveProjectTicketsPath({ slug: context.project.slug, path: context.project.path }), registry.desktopDb, specStateEffects(context))
  }
  // An Intent is read around the turns of its mission, and its agent hears of it in them.
  const announceStanding = (projectId: string, record: SpecRecord): void => {
    const env = harnessEnv(projectId)
    if (env) broadcast({ type: 'spec_record_updated', projectId, ticketId: record.id, summary: summaryOf(env, record), asks: readRailState(env, record.id)?.asks, timestamp: new Date().toISOString() } as unknown as WsMessage)
  }
  // That the delivery of a build waits for the person is no change of its Spec: who follows it is told when a turn of
  // its agent begins, and when one is over and only their word is missing. After the turn has let go of its mission.
  const announceDelivery = (conversationId: string, began: boolean): void => {
    setImmediate(() => { try {
      const projectId = getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id, env = projectId ? harnessEnv(projectId) : null
      const record = env && buildOfConversation(env, conversationId)
      if (!projectId || !record || record.mode === 'alone') return
      const summary = withDelivery(env, projectId, record, summaryOf(env, record))
      if (began ? record.state === 'building' : summary.waits) broadcast({ type: 'spec_record_updated', projectId, ticketId: record.id, summary, timestamp: new Date().toISOString() } as unknown as WsMessage)
    } catch (error) { console.warn(`[spec-state] what the delivery of the build in ${conversationId} waits for was not told:`, error instanceof Error ? error.message : error) } })
  }
  const defining = tieDefining({ db: registry.desktopDb, missions: agentChatManager, envFor: harnessEnv, moved: announceStanding })
  onBackgroundTurnEnded((conversationId) => defining.ended(conversationId, true))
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
    tellNow: (conversationId, text) => agentChatManager.tellNow(conversationId, text),
  })
  agentChatManager.setFlowTurnContext(flowTurnContext)
  // The supervisor of the rails: Specs being built with nobody present. It keeps their agents
  // going and makes the rules of each Spec hold. A restart loses nothing: its next pass carries on.
  // Turns and time worked are the agent's own; the spend also counts what Specrails called for the Spec (its reviewer).
  const railTotals = registry.desktopDb.prepare("SELECT COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN 1 ELSE 0 END), 0) AS turns, COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN duration_ms ELSE 0 END), 0) AS worked, SUM(total_cost_usd) AS spent FROM agent_invocations WHERE conversation_id = ? AND started_at >= ? AND finished_at IS NOT NULL")
  const announceSpecChange = (projectId: string, change: SpecChange): void => {
    const env = registry.getContext(projectId) && harnessEnv(projectId)
    if (!env) return
    const timestamp = new Date().toISOString()
    if (change.cardChanged) broadcast({ type: 'ticket_updated', ticket: change.ticket, projectId, timestamp } as unknown as WsMessage)
    broadcast({ type: 'spec_record_updated', projectId, ticketId: change.record.id, summary: summaryOf(env, change.record), timestamp } as unknown as WsMessage)
  }
  const workedOf = workedIn(registry.desktopDb)
  const awake = createAwakeLog({ load: () => getDesktopSetting(registry.desktopDb, 'awake_log_v1') ?? undefined, save: (value) => setDesktopSetting(registry.desktopDb, 'awake_log_v1', value) })
  setHarnessGaps(awake.gaps)
  let scheduled: ReturnType<typeof setUpSchedule> | null = null
  const railPorts = createRailPorts({
    projects: () => registry.listContexts().flatMap((context) => { const env = harnessEnv(context.project.id); return env ? [{ projectId: context.project.id, path: context.project.path, env }] : [] }),
    mission: (conversationId) => getAgentConversation(registry.desktopDb, conversationId) ?? null,
    totals: (conversationId, since) => {
      const row = railTotals.get(conversationId, since) as { turns: number; worked: number; spent: number | null }
      return { turns: row.turns, workedMs: workedOf(conversationId, since, awake.lost), spentUsd: row.spent }
    },
    lastFailure: (conversationId, since) => lastTurnFailure(registry.desktopDb, conversationId, since),
    busy: (conversationId) => agentChatManager.isBusy(conversationId),
    answered: (conversationId) => { const { streamingText, tool, turn, background } = agentChatManager.conversationLive(conversationId); return !!(streamingText || tool || turn?.piece || background?.turn.piece) },
    // The one that runs now: what another one worked before the person cut it is in the totals already.
    turnStartedAt: (conversationId) => { const { startedAt, turn, background } = agentChatManager.conversationLive(conversationId); return turn?.startedAt ?? startedAt ?? background?.startedAt },
    planStep: currentPlanStep,
    networkWaiting: (conversationId) => agentChatManager.networkWait(conversationId) !== null,
    engineTurns: engineTurnsOf(registry.desktopDb),
    turnsOf: turnsOf(registry.desktopDb),
    lost: awake.lost,
    lastSaidAt: lastSaidIn(registry.desktopDb),
    askedByPerson: askedByPerson(registry.desktopDb),
    quotaResumeAt,
    startTurn: async (conversationId, text, key) => agentChatManager.goOnAfterNetwork(conversationId) ? 'started' : agentChatManager.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }),
    abort: (conversationId, by) => { agentChatManager.abort(conversationId, { by }) },
    deliverAgain: (projectId, id) => { const context = registry.getContext(projectId), env = harnessEnv(projectId); if (context && env) repeatDelivery({ context, env, desktopDb: registry.desktopDb, author: SPECRAILS, announce: (change) => announceSpecChange(projectId, change) }, id) },
    isOurs: async (projectId, prUrl) => { const context = registry.getContext(projectId); return !!context && pullRequestsOf(context.project)(prUrl) },
    readCi: async (cwd, prUrl) => { const status = await readPrCiStatus(defaultExec, cwd, prUrl); return { state: status.state, failing: status.failing, headSha: status.headSha } },
    capacity: () => railCapacity(registry.desktopDb),
    // A spending limit of the project or of the app that is used up holds every rail of the project.
    limitSpent: (projectId) => registry.getContext(projectId)?.dailyBudgetRejection?.()?.detail ?? null,
    readPullRequest: (cwd, prUrl) => readPrLifecycle(defaultExec, cwd, prUrl),
    readBranches: async (projectId, record) => { const context = registry.getContext(projectId), env = harnessEnv(projectId); return context && env ? branchStandings(context.project, env, record) : ['unknown'] },
    changed: announceSpecChange,
    chainMoved: (projectId, chain) => {
      const env = harnessEnv(projectId)
      if (env) broadcast({ type: 'spec_chain_updated', projectId, chainId: chain.id, chain: chainNews(env, chain), timestamp: new Date().toISOString() })
    },
    moved: announceStanding,
    delivering: isDelivering,
    // Of what was launched by a list: its hour limit, what all of them may spend, and what it leaves free of a plan.
    holds: (projectId, id) => scheduled?.holds(projectId, id) ?? null,
  })
  // What a Spec built alone waits for is one row of its mission, written again with whatever changes the Spec: a stop, or the person who takes it up, ends the wait too.
  getMobileEventBus().onMessage((message) => {
    const { type, projectId, ticketId } = message as { type: string; projectId?: string; ticketId?: number }
    const env = type === 'spec_record_updated' && projectId && ticketId ? harnessEnv(projectId) : null, record = env && readSpecRecord(env.projectHome, ticketId!)
    const wait = env && record && railWaitRow(record, readRailState(env, record.id))
    if (wait) agentChatManager.upsertSystemRow(record.conversationId!, wait.row, wait.key)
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
      // Who builds it: the agent the person chose, else the one of the mission that planned the chain, else the project's. The
      // project's too when that agent is not on this computer: it may have been chosen on another one.
      const wanted = chainEngineOf(env, chain), engine = wanted && isProviderUsable(wanted.provider) ? wanted : undefined
      const provider = engine?.provider ?? (context.project as { provider?: string }).provider ?? 'claude'
      const started = await startChainMember(env, chain, record, {
        ...buildStartDeps(context, record.id, provider),
        projectId,
        head: (checkoutPath) => headOf(defaultGitRunner, checkoutPath),
        setAside: (checkout, label) => setAsideUncommitted(defaultGitRunner, checkout, label),
        branchFor: (named, used) => freeBranchName(defaultGitRunner, context.project.path, chainBranchName(named), used),
        openConversation: (spec) => {
          const conversation = createAgentConversation(registry.desktopDb, { provider, model: engine?.model ?? null, reasoningEffort: engine?.effort ?? null, pinnedProjectId: projectId, title: buildingTitle(spec) })
          agentChatManager.notifyConversationCreated(conversation.id)
          putAwayPlanner({ desktopDb: registry.desktopDb, env, broadcast }, chain, spec.id, conversation.id)
          return conversation.id
        },
      })
      for (const branch of started.setAside) console.info(`[harness] chain ${chain.id}: work nobody delivered was set aside in ${branch} before spec ${record.id} started`)
      return started.change
    },
    changed: announceSpecChange,
    moved: (projectId, chain) => {
      const env = harnessEnv(projectId)
      if (env) broadcast({ type: 'spec_chain_updated', projectId, chainId: chain.id, chain: chainNews(env, chain), timestamp: new Date().toISOString() })
    },
    mayStart: (projectId, chain) => scheduled?.mayStart(projectId, chain) ?? true,
    now: () => new Date(),
  }
  // Cloud profiles: who may build each Spec is known before the supervisor's first pass.
  let whoHasEach: Promise<unknown> = registry.whenWarm()
  if (isCloudProfilesEnabled()) {
    const cloudProfiles = _cloudProfiles = setUpCloudProfiles({ registry, port, broadcast, quietUntil: () => { const quiet = scheduled?.schedule.quiet(), now = Date.now(); return quiet && Date.parse(quiet.from) <= now && now < Date.parse(quiet.to) ? Date.parse(quiet.to) : null }, scheduledThere: items => scheduled?.schedule.takenThere(items), engines: () => getDetectedIdsSync()?.filter((id) => !isLocalAdapterId(id)) ?? null, plans: { meters: () => _usageService?.snapshot() ?? null, limits: () => quotaStore.views(), read: () => { _usageService?.refresh(undefined, true) } }, mcpCall: () => (deviceId, tool, args) => mcpManager.callForDevice(deviceId, tool, args), watched: () => clients.size > 0, envOf: harnessEnv, handover: railPorts, missions: { lost: (id) => agentChatManager.missionLost(id), taken: (id) => agentChatManager.missionTaken(id), late: (id, messages) => agentChatManager.missionCaughtUp(id, messages) }, rails: railPorts, announce: announceSpecChange, working: conversationId => { const { startedAt, background } = agentChatManager.conversationLive(conversationId); return startedAt ?? background?.startedAt ?? null } })
    bindProjectOwnership(cloudProfiles.ownership)
    registry.onProjectRemoved(({ id }) => cloudProfiles.projectGone(id))
    const inStep = registry.whenWarm().then(() => cloudProfiles.start()).catch(logRejection('cloud profiles start'))
    whoHasEach = inStep
    agentChatManager.holdRestoredWaits(cloudProfiles.isShared, inStep)
  } else bindMissionHomes('all-here')
  // What is left for an hour: it begins with nobody there, and its page, its card and the assistants read and change it here.
  const schedule = scheduled = setUpSchedule({
    registry, port, broadcast, envOf: harnessEnv, rails: railPorts, awake, quotaResumeAt, isSignedOut: (projectId) => _cloudProfiles?.isSignedOut(projectId) ?? false,
    usage: { snapshot: () => _usageService?.snapshot() ?? null, refresh: (provider) => { _usageService?.refresh(provider, true) } },
  })
  app.use('/api/schedule', schedule.router)
  startRailSupervisor(railPorts, undefined, undefined, undefined, chainPorts, awake.isSettled, schedule)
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
    onSpend: (projectId) => { if (projectId) agentChatManager.notifySpendingInvalidated(projectId) },
    broadcast: (message) => broadcast(message as unknown as WsMessage),
  }))
  registry.onSettingsChanged((scope) => { void missionCoreSessions.refreshSubagentPolicy(scope).catch(logRejection('mission subagent policy refresh')) })
  registry.onProjectRemoved(({ slug }) => { void sessionHosts.stop(slug).catch(logRejection('session host stop')) })
  // Publish the instance to the process-wide registry so the rails layer can
  // post PR-decision cards (safe-pr-review-flow). Left null when agent chat is
  // disabled — the rails callers are null-safe and simply skip the card.
  setAgentChatManager(isAgentChatEnabled() ? agentChatManager : null)
  void whoHasEach.then(() => goOnWithWhatTheySaid(registry, harnessEnv)).catch(logRejection('agreements that were waiting'))
  // Before the agent router: `/api/agent/session-hosts` is not a conversation route.
  app.use('/api/agent/session-hosts', createSessionHostsRouter({
    hosts: () => sessionHosts.hosts(),
    retry: (scope) => sessionHosts.retry(scope),
    startAhead: (projectId) => missionCoreSessions.startHostAhead(projectId),
  }))
  // Workspace plans (mission-workspace-plan): the person approves the agent's plan on its card and the
  // server sets the workspace up through the app's own routes (clone, projects, memberships, spec scope).
  app.use('/api/agent/conversations/:id/messages/:messageId/workspace-plan', missionElsewhereGate(registry.desktopDb))
  app.use('/api/agent', createWorkspacePlanRouter({
    setup: createWorkspaceSetup(createAppWorkspacePort({
      desktopDb: registry.desktopDb,
      listProjects: () => registry.listProjects(),
      api: createInternalApi({ port, caller: { kind: 'app' } }),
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
    goOn: (conversationId, turnKey, applied) => {
      updateAgentConversation(registry.desktopDb, conversationId, { pinned_project_id: applied.projectId })
      const queued = agentChatManager.isBusy(conversationId)
      void agentChatManager.startAutomaticTurn(conversationId, workspaceReadyNote(applied), { turnKey, label: 'Specrails' }).catch(logRejection('workspace plan turn'))
      return { queueId: turnKey, queued }
    },
  }))
  // What its agent proposes to leave for an hour: the person accepts it on its card.
  app.use('/api/agent/conversations/:id/messages/:messageId/schedule-plan', missionElsewhereGate(registry.desktopDb))
  app.use('/api/agent', createSchedulePlanRouter({
    schedule: schedule.schedule, now: Date.now,
    message: (conversationId, messageId) => {
      const message = getAgentMessage(registry.desktopDb, messageId)
      return message && message.conversation_id === conversationId ? { role: message.role, content: promoteAgentProtocolFences(message.content), intents: message.intents } : null
    },
    projectOf: (name, conversationId) => name === null ? getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id ?? null
      : registry.listProjects().find(({ id, slug }) => slug === name || id === name)?.id ?? null,
    computerOf: name => computerNamed(_cloudProfiles, name),
    recordAccepted: (messageId, proposalIndex, config) => { setAgentMessageIntent(registry.desktopDb, messageId, { kind: 'schedule-plan', proposalIndex, status: 'accepted', at: new Date().toISOString(), config }) },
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
    // They agreed on the card, or delivered from another screen: what its agent had asked is answered.
    answeredAt: (conversationId) => {
      const projectId = getAgentConversation(registry.desktopDb, conversationId)?.pinned_project_id, env = projectId ? harnessEnv(projectId) : null
      return env ? decidedIn(env, conversationId) : undefined
    },
    pictureElsewhere: async (projectId, id, which, size) => await _cloudProfiles?.pictureElsewhere(projectId, id, which, size) ?? { why: 'not_there' },
    onStopped: (id) => getTerminalManager().endMission(id),
    onPermanentlyDeleted: (id) => {
      _cloudProfiles?.forgetPictures(id)
      missionDeletedForGood(registry.desktopDb, id)
      for (const context of registry.listContexts()) {
        try { deleteMissionResourceHistory(context, id) } catch (error) {
          console.error(`[mission-resources] cleanup failed for project ${context.project.id}; will retry on open:`, error)
        }
      }
    },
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
  setUsageBillingLookup((provider) => usageService.billing(provider))
  // Restart continuity (modules/continuity): resume offers and the update
  // restart's "is anything running?" check.
  const continuityRouter = express.Router()
  // What is running right now: the update restart asks it, and automatic Core updates wait for none.
  const activeWork = () => {
    const live = agentChatManager.activeTurns()
    const turning = new Set(live.turns.map((turn) => turn.conversationId))
    for (const session of live.sessions) if (session.liveSubagents > 0) turning.add(session.conversationId)
    // A rail goes on by itself also while it waits or is in line: a restart would come under it.
    const rails = new Set(railsAtWork(railPorts.projects))
    return { missions: [...turning].filter((id) => !rails.has(id)).length, runs: rails.size, scheduled: schedule.schedule.aboutToBegin() }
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
    // Turns in flight (Desktop's or the agent's own), Core still working in the background.
    missionTurns: () => agentChatManager.keepAwakeMissions().working,
    schedule: () => schedule.schedule.keepsAwake(),
    waitingRails: () => railsKeepingAwake(railPorts, (projectId, conversationId, waiting) => waiting === 'quota' ? quotaResumeAt(getAgentConversation(registry.desktopDb, conversationId)?.provider ?? '') : waiting === 'limit' ? registry.getContext(projectId)?.dailyBudgetRejection?.()?.resetsAt ?? null : null),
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
    coreAutoUpdate: { busy: () => { const { missions, runs, scheduled: soon } = activeWork(); return missions + runs + soon > 0 } },
    cloudProfiles: () => _cloudProfiles,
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
    _cloudProfiles?.looked()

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
  app.use(withFramesOfItsOwn, express.static(clientDist))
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
  removePidFile()
  releaseDataHomeLock()
  // Stop every provider owner independently. A failure in Mobile/MCP must not
  // skip Agent Chat.
  await Promise.allSettled([
    Promise.resolve().then(() => _usageService?.dispose()),
    Promise.resolve().then(() => _power?.dispose()),
    Promise.resolve().then(() => _cloudProfiles?.stop()),
    Promise.resolve().then(() => _policyDenialSpool?.stop()),
    Promise.resolve().then(() => _quotaStore?.dispose()),
    Promise.resolve().then(() => bindExecutionSlots(null)),
    Promise.resolve().then(() => _registry?.shutdown()),
    Promise.resolve().then(() => getTerminalManager().shutdown()),
    Promise.resolve().then(() => _mobileGateway?.stop()),
    Promise.resolve().then(() => _mcpManager?.stop()),
    Promise.resolve().then(() => _agentChatManager?.shutdown()),
    // What is being verified or delivered: its commands would go on by themselves in checkouts the next start takes up.
    // After the missions, so that no agent is told of it.
    Promise.resolve().then(() => cancelJobs('', new SpecRecordError('invalid-state', 'Specrails is closing.'))),
    // Core session hosts record running work as interrupted and release their journals.
    Promise.resolve().then(() => _sessionHosts?.stopAll()),
    // Prepared run checkouts nobody claimed: a later start would only sweep them
    // when it prepares in the same repository again.
    Promise.resolve().then(() => closePreparedCheckouts()),
  ])
  // The shell can exit before its application descendants. Keep the event
  // loop alive for the owned-group escalation before server.close exits us.
  const remainingBackground = await awaitBackgroundProcessesStopped(6000)
  if (remainingBackground.length) console.error('[shutdown] background applications still alive after stop deadline:',
    remainingBackground.map(({ pid, processId, error }) => ({ pid, processId, error })))
  try { closeBackgroundProcessPersistence() }
  catch (error) { console.error('[shutdown] background process history could not be flushed:', error) }
  // Force-close lingering WebSocket / keep-alive sockets so server.close()'s
  // callback actually fires. The persistent /ws client connection and terminal
  // sockets would otherwise hold the server open, stalling the port release that
  // a relaunching desktop instance is waiting on. (Node 18.2+.)
  try { endWithSockets([wss, terminalWss, browserWss]) } catch { /* ignore */ }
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
