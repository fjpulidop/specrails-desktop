import { z } from 'zod'
import type { McpToolContext, McpToolSpec } from './types'
import type { ProjectContext } from '../../project-registry'
import { requireProject, requireRepository, toolTierAllowed } from './types'
import { startBackgroundProcess, getBackgroundProcess, getBackgroundProcessLogs, listBackgroundProcesses } from '../../transient-children'
import { resolveBackgroundCwd, backgroundProcessHooks, backgroundStartBusyReason, stopOwnedBackgroundProcess } from '../../modules/terminals/runtime/background-process-service'
import { withAppUrls } from '../../modules/terminals/runtime/app-urls'
import { getProjectRepositories } from '../../project-repositories'
import { actionEnum, type ActionFields } from './actions'
import { appDebugService, appLogPageRequest, appLogsService, deviceControlsService, formatAppLogEntry, liveReloadService, mobileLogSession, mobileTests } from '../../modules/tapflow'
import { mobileFlows, mobileOfferEnv, mobileTestRunView, startMobileTest } from '../../modules/tapflow'

/**
 * `specrails_background`: long-running application processes (dev servers,
 * watchers) owned by an authenticated in-app agent conversation. Moved out of
 * `specrails_jobs`; `specrails_jobs(background_*)` are hidden aliases.
 */

const APP_URLS_HINT = 'appUrls are the addresses this process announced. Give the user each as a clickable markdown link: local opens on this computer; network opens from a phone or another device on the same Wi-Fi/VPN. No network URL means the server only listens on this computer (it was started without its host/LAN flag).'

const FLOW_APP_HINT = 'Started in the Intent worktree. Read specrails_system(background, op:"logs", id:<pid>, options:{processId}) now for the listening URL or a startup failure, then give the user the appUrls as clickable links. The Intent bar shows Preview and Stop while it runs; Specrails stops it when the Intent is paused, discarded or handed off.'

export const BACKGROUND_ACTIONS = ['start', 'list', 'logs', 'kill', 'mobile_test', 'mobile_tests', 'mobile_status', 'mobile_logs', 'mobile_reload', 'mobile_device', 'flows', 'flow_get', 'flow_save', 'flow_delete', 'flows_run'] as const

export const BACKGROUND_ACTION_FIELDS: Record<string, ActionFields> = {
  start: { required: ['command', 'confirmed'], optional: ['repositoryId', 'cwd', 'allowWhileBusy'] },
  list: { optional: ['chatId', 'includeFinished', 'limit', 'offset'] },
  logs: { required: ['pid'], optional: ['processId', 'chatId', 'limit'] },
  kill: { required: ['pid'], optional: ['processId'] },
  mobile_test: { required: ['platforms'], optional: ['target', 'branch', 'devices'] },
  mobile_tests: { optional: ['platforms', 'filter'] },
  mobile_status: { required: ['runId'], optional: ['platforms', 'filter'] },
  mobile_logs: { optional: ['runId', 'platforms', 'filter', 'limit'] },
  mobile_reload: { required: ['runId'], optional: ['platforms', 'filter'] },
  mobile_device: { required: ['runId', 'filter'], optional: ['platforms'] },
  flows: {},
  flow_get: { required: ['flowFile'] },
  flow_save: { required: ['name', 'yaml'], optional: ['description'] },
  flow_delete: { required: ['flowFile'] },
  flows_run: { optional: ['files'] },
}

const FLOWS_HINT = 'App flows live in the repository at .tapflow/flows/<name>.yaml (inside your Intent worktree during an Intent, so they go with its delivery; outside an Intent you may save or delete them only when flows says writable, a setting the person turns on). flow_save validates with Tapflow\'s own parser and writes it (same name = overwrite); its description becomes the comment at the top. Run them with flows_run after mobile_test put the app on a device; results come back in flows (lastResult) and the mission\'s Processes.'

const MOBILE_HINT = 'Building and installing on the device (Test in Mobile Device); the mission shows its card and opens the device window for the person. Wait with specrails_wait(until, refs:[the run ref]) until it settles, then read specrails_integrations(mobile_status, ref) and tell the user the device it runs on (they open it from Specrails) or the reason it failed. Once it runs, read specrails_integrations(mobile_logs, ref) for errors or a crash. The build and Tapflow\'s log are in the mission\'s Processes.'

const TESTS_HINT = 'Running the app\'s own tests in the mission\'s Processes (the mission shows their card). Read specrails_integrations(mobile_tests_status, options.runId) until state is passed, failed or error; for failures, read the file:line each one names and fix the code (or the test, when the test is wrong), then run mobile_tests again. Report passed/failed per suite in one or two lines. Linter suites list issues as error or warning with the rule and file:line: fix the errors (they fail the suite) and the warnings your change introduced.'

const RELOAD_HINT = 'Applied to the app already running on the device (no new run). React Native/Expo: Fast Refresh applies saved files by itself; Flutter: saved Dart files hot reload by themselves (filter {full: true} = hot restart, for state or initState changes); native apps: an incremental build, reinstall and relaunch. On errors, fix the file:line they name and reload again; then check the screen or the log (mobile_logs).'

const DEVICE_HINT = 'Done on the device the app runs on; it is a marker in the app\'s log too. Check the effect on the screen or in mobile_logs.'

const PERF_HINT = 'CPU is % of one core (above 100 = several cores); memory is the footprint (iOS) or PSS (Android) in bytes. A memoryGrowthPerMinute that stays positive over minutes of the same screen suggests a leak; spikes line up with what the app logged (mobile_logs).'
const NETWORK_HINT = 'Requests rebuilt from CFNetwork\'s log: hostOnly means the connection was reused, so only the host is certain. lines are #N in mobile_logs (cursor around:N for the context of a failure).'

const LOGS_DIGEST_HINT = 'The app\'s log on the device, recorded since launch (live while the app\'s device is up). groups = errors and warnings by message (line = #N of the latest); crash = the last crash with its stack (→ = the app\'s own frames). Read lines with filter: { levels: ["error"], query (messages and tags; /pattern/ for a regular expression), scope: "all" for the system frameworks too, cursor: "before:N" / "after:N" / "around:N" }. iOS print() reaches this log only once captured: specrails_integrations(mobile_device, ref, options:{control:"capture_console"}) relaunches the app with its stdout/stderr here (lasts for this run); for lasting diagnostics suggest Logger/os_log.'
const LOGS_PAGE_HINT = 'Lines: #N time level pid/tid tag message. Older: filter.cursor "before:<first #N>"; newer: "after:<last #N>"; a line\'s context: "around:<#N>" without other filters.'

/** Tool arguments of mobile_logs as a page request: `/…/` is a regular expression, the cursor names one direction. */
export function appLogToolArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { levels: Array.isArray(args.levels) ? args.levels.slice(0, 6) : typeof args.levels === 'string' ? args.levels : undefined, scope: args.scope, limit: args.limit }
  const query = typeof args.query === 'string' ? args.query.trim().slice(0, 500) : ''
  const pattern = /^\/(.+)\/$/.exec(query)
  if (pattern) { out.query = pattern[1]; out.regex = true } else if (query) out.query = query
  const cursor = typeof args.cursor === 'string' ? /^(before|after|around):(-?\d+)$/.exec(args.cursor.trim()) : null
  if (cursor) out[cursor[1]!] = Number(cursor[2])
  return out
}

/**
 * The ACTIVE Intent of the authenticated conversation in this project, through
 * the project's Intent use cases (bound at composition). A paused or settling
 * Intent, a missing Intent service or a failing lookup all mean "no Intent".
 */
export function activeFlowWorkspace(projectCtx: Pick<ProjectContext, 'flow'>, conversationId: string | null | undefined): { flowId: string; worktreePath: string; repositoryId?: string } | null {
  if (!conversationId) return null
  try {
    const flow = projectCtx.flow?.getByConversation(conversationId)
    if (!flow || flow.state !== 'active' || flow.step !== null || !flow.worktreePath) return null
    // `repositoryId`: the non-primary repository the Intent runs in (absent ⇒ primary).
    return { flowId: flow.id, worktreePath: flow.worktreePath, ...(flow.repositoryId ? { repositoryId: flow.repositoryId } : {}) }
  } catch {
    return null
  }
}

/**
 * Entering Intent already granted write and execution in the Intent worktree, so
 * inside an ACTIVE Intent the in-app agent may start (with the user's explicit
 * confirmation) and stop that Intent's background processes below the
 * Autonomous level. Everything else keeps the ladder.
 */
export function flowBackgroundException(ctx: McpToolContext, args: Record<string, unknown>): boolean {
  const action = args.action
  // Running the app of its own active Intent on a device is the same grant as its dev server.
  // Its own Intent's flows are files of its worktree: the same grant as editing them.
  if (action === 'flow_save' || action === 'flow_delete' || action === 'flows_run') {
    try { return activeFlowWorkspace(requireProject(ctx, args.projectId as string | undefined), ctx.originConversationId) !== null } catch { return false }
  }
  if (action === 'mobile_test' || action === 'mobile_tests' || action === 'mobile_status' || action === 'mobile_reload' || action === 'mobile_device') {
    if (action === 'mobile_test' && (args.target ?? 'mission') !== 'mission') return false
    try { return activeFlowWorkspace(requireProject(ctx, args.projectId as string | undefined), ctx.originConversationId) !== null } catch { return false }
  }
  if (action !== 'start' && action !== 'kill') return false
  if (action === 'start' && args.confirmed !== true) return false
  let projectCtx: ProjectContext
  try { projectCtx = requireProject(ctx, args.projectId as string | undefined) } catch { return false }
  const flow = activeFlowWorkspace(projectCtx, ctx.originConversationId)
  if (!flow) return false
  if (action === 'start') return true
  const pid = args.pid
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return false
  const process = getBackgroundProcess(pid, typeof args.processId === 'string' ? args.processId : undefined)
  return process?.flowId === flow.flowId && process.projectId === projectCtx.project.id && process.chatId === ctx.originConversationId
}

function requireFirstPartyConversation(ctx: McpToolContext, action: string): string {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) {
    throw new Error(`${action} is available only to an authenticated in-app agent turn.`)
  }
  return ctx.originConversationId
}

export function backgroundTool(): McpToolSpec {
  return {
    name: 'specrails_background',
    title: 'Background processes',
    description:
      'Long-running application processes (dev servers, watchers) of an in-app agent conversation. ' +
      'Actions: start (destructive, in-app agent only; confirmed:true after the person approved this exact command; inside an active Intent it runs in the Intent worktree and is allowed below the Autonomous level), ' +
      'list (read; running first, then recent history), logs (read; bounded stdout/stderr and lifecycle), ' +
      'kill (destructive, in-app agent only; stopping is not yet stopped), ' +
      'mobile_test (write, in-app agent only: build the iOS/Android app and open it on a simulator/emulator inside Specrails through Tapflow; target "mission" = your active Intent worktree (default), "checkout", or "branch" with branch; platforms ["ios"]/["android"]/both; devices {ios?, android?}; allowed below the Autonomous level inside your active Intent; returns runId/loopRunId), ' +
      'mobile_tests (write: run the app\'s own tests — XCTest on the simulator, Gradle unit/instrumented, flutter test, Jest — and the linters it set up — SwiftLint, Android Lint, detekt, ktlint, the Dart analyzer, ESLint — in your Intent worktree, else the project; platforms; filter {scope: "unit" | "lint" | "device"} for only those; returns runId), ' +
      'mobile_status (read: a mobile test run\'s state, device and failure reason; with a mobile_tests runId, each suite\'s counts and failures with file:line; filter {view: "perf"} = the app\'s CPU (% of one core) and memory over time, with peaks and memory growth per minute; filter {view: "network", failed?, query?} = the app\'s HTTP requests on iOS: URL, status, duration, bytes, errors), ' +
      'mobile_reload (write: apply the working copy\'s code to the app a mobile_test run launched, without a new run — Fast Refresh, Flutter hot reload (filter {full: true}: hot restart), or a native incremental rebuild and relaunch; returns the outcome and compile errors), ' +
      'mobile_device (write: act on the device of a mobile_test run; filter {control: location {latitude, longitude} | location_route {points, speed m/s} | location_clear | open_url {url} | push {title, body, data} (iOS) | permission {service, change grant|revoke|reset} | appearance {mode dark|light} | biometric {result match|no_match|enroll|unenroll} | network {offline} (Android) | capture_console (iOS: relaunch with print() output in mobile_logs)}), ' +
      'mobile_logs (read: the launched app\'s own log on the device and its crash: a digest by default, or lines filtered by levels/query/tag and paged with before/after/around; runId else your newest run), ' +
      'flows (read: the app flows in .tapflow/flows/ with what each does and its last result), flow_get (read), flow_save (write: create or overwrite, validated), flow_delete (write), flows_run (write: run flows on the device of the last mobile_test). Arguments per action: specrails_describe.',
    hintTier: 'read',
    tier: (a) => (a.action === 'start' || a.action === 'kill' ? 'destructive' : a.action === 'mobile_test' || a.action === 'mobile_tests' || a.action === 'mobile_reload' || a.action === 'mobile_device' || a.action === 'flow_save' || a.action === 'flow_delete' || a.action === 'flows_run' ? 'write' : 'read'),
    tierException: flowBackgroundException,
    actionFields: BACKGROUND_ACTION_FIELDS,
    inputSchema: {
      action: actionEnum(BACKGROUND_ACTIONS),
      projectId: z.string().optional().describe('Project id (defaults to the active project)'),
      command: z.string().optional().describe('start: shell command'),
      confirmed: z.boolean().optional().describe('start: must be true after explicit user confirmation for this exact command'),
      allowWhileBusy: z.boolean().optional().describe('start: override the active job/loop guard after explicit user confirmation'),
      repositoryId: z.string().min(1).optional().describe('start: repository membership id; required for multi-repository projects (ignored inside an active Intent)'),
      cwd: z.string().optional().describe('start: cwd inside the selected repository (inside the Intent worktree during an Intent); see workspacePaths in specrails_projects(get)'),
      pid: z.number().int().positive().optional().describe('logs/kill: process pid'),
      processId: z.string().min(1).max(200).optional().describe('logs/kill: execution UUID from start/list; pass with pid to avoid a reused PID'),
      chatId: z.string().optional().describe('list/logs from an external client: the owning conversation id (in-app turns use their own)'),
      includeFinished: z.boolean().optional().describe('list: include finished/disconnected executions (default true)'),
      limit: z.number().int().positive().max(200).optional().describe('list: page size (default 50); logs: last N lines (default 100)'),
      offset: z.number().int().nonnegative().optional().describe('list: page offset'),
      platforms: z.array(z.enum(['ios', 'android'])).optional().describe('mobile_test: ["ios"], ["android"] or both'),
      target: z.enum(['mission', 'checkout', 'branch']).optional().describe('mobile_test: mission (your Intent worktree), checkout (the project as it is), branch; default: mission in an Intent, else checkout'),
      branch: z.string().max(250).optional().describe('mobile_test: the branch, with target branch'),
      devices: z.object({ ios: z.string().max(128).optional(), android: z.string().max(128).optional() }).optional().describe('mobile_test: Tapflow device id per platform (else Tapflow picks)'),
      runId: z.string().max(100).optional().describe('mobile_status / mobile_logs: the runId mobile_test returned (mobile_logs: else your newest run)'),
      filter: z.record(z.string(), z.unknown()).optional().describe('mobile_tests: {scope: "unit"} for the tests that need no device. mobile_logs: lines instead of the digest. levels: ["error", …] (debug, info, notice, warning, error, fault); scope: "app" (default: the app\'s own lines plus any error) or "all" (system frameworks too); query: text in messages and tags, /pattern/ for a regular expression; cursor: "before:N", "after:N" or "around:N" (#N line numbers)'),
      flowFile: z.string().max(100).optional().describe('flow_get/flow_delete: the file from flows (e.g. add-task.yaml)'),
      name: z.string().max(120).optional().describe('flow_save: the flow name (its file name)'),
      yaml: z.string().max(200_000).optional().describe('flow_save: the flow YAML (name, appId, tags, steps)'),
      description: z.string().max(500).optional().describe('flow_save: what the flow checks, in one line'),
      files: z.array(z.string().max(100)).max(100).optional().describe('flows_run: flow files to run (all when absent)'),
    },
    async handler(ctx, args) {
      const action = args.action as string
      switch (action) {
        case 'start': {
          const command = args.command as string | undefined
          if (!command || !command.trim()) throw new Error('start requires a "command".')
          if (args.confirmed !== true) throw new Error('start requires confirmed:true after explicit user confirmation for this exact command.')
          const chatId = requireFirstPartyConversation(ctx, 'background start')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          // Inside an active Intent the app runs in the Intent worktree (never the
          // project checkout), tagged with the Intent so it stops with it. The
          // worktree is isolated, so the project's busy guard does not apply.
          const flow = activeFlowWorkspace(projectCtx, chatId)
          if (flow) {
            const cwd = resolveBackgroundCwd(flow.worktreePath, args.cwd as string | undefined, 'the Intent worktree')
            const repository = flow.repositoryId ? getProjectRepositories(projectCtx.project).find((member) => member.id === flow.repositoryId) : undefined
            const process = startBackgroundProcess(command.trim(), cwd, chatId.trim(), projectCtx.project.id,
              backgroundProcessHooks(ctx.broadcast), { flowId: flow.flowId, ...(repository ? { repositoryId: repository.id, repositoryName: repository.name } : {}) })
            return { ok: true, flowId: flow.flowId, cwd, process, hint: FLOW_APP_HINT }
          }
          // The Intent exception admitted this call, but the Intent ended meanwhile.
          if (ctx.agentTierLevel !== undefined && !toolTierAllowed(ctx, 'destructive')) throw new Error('The Intent is no longer active, so background start needs the Autonomous permission level again.')
          const busyReason = backgroundStartBusyReason(projectCtx)
          if (busyReason && args.allowWhileBusy !== true) {
            throw new Error(`background start refused because ${busyReason}. Wait for it to finish, or pass allowWhileBusy:true only after explicit user confirmation.`)
          }
          const repository = requireRepository(ctx, args.projectId as string | undefined, args.repositoryId as string | undefined)
          const cwd = resolveBackgroundCwd(repository.path, args.cwd as string | undefined)
          const process = startBackgroundProcess(command.trim(), cwd, chatId.trim(), projectCtx.project.id,
            backgroundProcessHooks(ctx.broadcast), { repositoryId: repository.id, repositoryName: repository.name })
          return { ok: true, repositoryId: repository.id, process,
            hint: 'Application command accepted, not proof of readiness. Preserve pid and processId; inspect specrails_system(background, op:"logs", id:<pid>, options:{processId}) now for the listening URL or startup failure as part of this launch, without asking for another permission to read. The user can inspect persisted logs from its chip or mission process history.' }
        }

        case 'mobile_test': {
          const chatId = requireFirstPartyConversation(ctx, 'background mobile_test')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const kind = args.target as string | undefined
          const branch = typeof args.branch === 'string' ? args.branch.trim() : ''
          if (kind === 'branch' && !branch) throw new Error('mobile_test with target "branch" needs "branch".')
          const target = kind === 'checkout' ? { kind: 'checkout' as const } : kind === 'branch' ? { kind: 'branch' as const, branch } : { kind: 'mission' as const }
          const devices = (args.devices ?? {}) as { ios?: string; android?: string }
          const request = { platforms: (args.platforms as Array<'ios' | 'android'> | undefined) ?? [], devices, conversationId: chatId }
          let started = await startMobileTest(projectCtx, { ...request, target }, mobileOfferEnv)
          // No target named: the mission's Intent worktree when it has one, else the project as it is.
          if (!kind && !started.ok && started.code === 'no_intent_session') started = await startMobileTest(projectCtx, { ...request, target: { kind: 'checkout' } }, mobileOfferEnv)
          if (!started.ok) throw new Error(started.error)
          return { ok: true, runId: started.runId, loopRunId: started.runId, hint: MOBILE_HINT }
        }

        case 'mobile_tests': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const started = mobileTests.run(projectCtx, {
            conversationId: ctx.originConversationId ?? null,
            ...(Array.isArray(args.platforms) ? { platforms: (args.platforms as string[]).filter((platform): platform is 'ios' | 'android' => platform === 'ios' || platform === 'android') } : {}),
            // filter.scope "unit" | "lint" | "device": only those suites (default: all).
            ...(['unit', 'lint', 'device'].includes(String((args.filter as { scope?: unknown } | undefined)?.scope)) ? { scopes: [(args.filter as { scope: 'unit' | 'lint' | 'device' }).scope] } : {}),
          })
          return { ok: true, runId: started.runId, hint: TESTS_HINT }
        }

        case 'mobile_status': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const debugView = (args.filter as { view?: unknown } | undefined)?.view
          if (debugView === 'perf' || debugView === 'network') {
            const filter = args.filter as { failed?: unknown; query?: unknown }
            const platform = Array.isArray(args.platforms) && args.platforms.length === 1 && (args.platforms[0] === 'ios' || args.platforms[0] === 'android') ? args.platforms[0] as 'ios' | 'android' : undefined
            const input = { runId: String(args.runId ?? ''), ...(platform ? { platform } : {}) }
            const result = debugView === 'perf' ? appDebugService.perf(projectCtx, input) : appDebugService.network(projectCtx, { ...input, failedOnly: filter.failed === true, ...(typeof filter.query === 'string' ? { query: filter.query } : {}), limit: 60 })
            if (!result.ok) throw new Error(result.error)
            return { ...result, hint: debugView === 'perf' ? PERF_HINT : NETWORK_HINT }
          }
          // A run of the app's tests (mobile_tests) reads the same way.
          const tests = mobileTests.get(projectCtx, String(args.runId ?? ''))
          if (tests) return { ...tests, ...(tests.state === 'running' ? { hint: 'Still running: read it again in a minute (a device suite builds the app first).' } : {}) }
          const view = mobileTestRunView(projectCtx, String(args.runId ?? ''))
          if (!view) throw new Error('No mobile test run with that runId in this project.')
          return view
        }

        case 'mobile_reload': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const platform = Array.isArray(args.platforms) && args.platforms.length === 1 && (args.platforms[0] === 'ios' || args.platforms[0] === 'android') ? args.platforms[0] as 'ios' | 'android' : undefined
          const result = await liveReloadService.reload(projectCtx, { runId: String(args.runId ?? ''), ...(platform ? { platform } : {}), full: (args.filter as { full?: unknown } | undefined)?.full === true })
          if (!result.ok) throw new Error(result.error)
          return { ...result.outcome, device: result.view ? { name: result.view.deviceName, platform: result.view.platform, mode: result.view.mode, onSave: result.view.onSave } : null, hint: RELOAD_HINT }
        }

        case 'mobile_device': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const filter = (args.filter && typeof args.filter === 'object' ? args.filter : {}) as Record<string, unknown>
          const platform = Array.isArray(args.platforms) && args.platforms.length === 1 && (args.platforms[0] === 'ios' || args.platforms[0] === 'android') ? args.platforms[0] as 'ios' | 'android' : undefined
          const result = await deviceControlsService.run(projectCtx, { runId: String(args.runId ?? ''), ...(platform ? { platform } : {}), command: { ...filter, action: filter.control ?? filter.action } })
          if (!result.ok) throw new Error(result.error)
          return { ok: true, summary: result.summary, device: result.device, hint: DEVICE_HINT }
        }

        case 'mobile_logs': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const located = mobileLogSession(projectCtx.db, {
            ...(typeof args.runId === 'string' && args.runId ? { runId: args.runId } : {}),
            ...(Array.isArray(args.platforms) && args.platforms.length === 1 ? { platform: args.platforms[0] as 'ios' | 'android' } : {}),
            conversationId: ctx.originConversationId ?? (typeof args.chatId === 'string' ? args.chatId : null),
          })
          if (!located.ok) throw new Error(located.error)
          const filter = args.filter && typeof args.filter === 'object' ? args.filter as Record<string, unknown> : {}
          const request = appLogPageRequest(appLogToolArgs({ ...filter, limit: args.limit ?? filter.limit }))
          const paging = Object.keys(filter).length > 0
          const logs = appLogsService()
          if (!paging) {
            const digest = logs.digest(projectCtx.project.id, located.sessionId, request)
            if (!digest.ok) throw new Error(digest.error)
            const { session, counts, crash, groups, tail } = digest.value
            return {
              runId: located.runId, app: session.app, device: session.deviceName, platform: session.platform, live: session.live,
              ...(session.endReason ? { ended: session.endReason } : {}), counts, crash,
              groups: groups.map((group) => ({ level: group.level, tag: group.tag, message: group.message, count: group.count, line: group.entry })),
              tail, hint: LOGS_DIGEST_HINT,
            }
          }
          const page = logs.page(projectCtx.project.id, located.sessionId, { ...request, limit: Math.min(request.limit ?? 60, 400) })
          if (!page.ok) throw new Error(page.error)
          const { session, counts, matched, entries, hasBefore, hasAfter } = page.value
          return {
            runId: located.runId, app: session.app, device: session.deviceName, live: session.live, counts, matched,
            lines: entries.map((entry) => `#${entry.i} ${formatAppLogEntry(entry, session.platform).slice(11, 2000)}`),
            hasBefore, hasAfter, hint: LOGS_PAGE_HINT,
          }
        }

        case 'flows': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const out = mobileFlows.list(projectCtx, ctx.originConversationId ?? null)
          return { ...out, hint: FLOWS_HINT }
        }

        case 'flow_get': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const flow = mobileFlows.read(projectCtx, String(args.flowFile ?? ''), ctx.originConversationId ?? null)
          if (!flow) throw new Error('No such flow: list them with specrails_integrations(mobile_flows).')
          return flow
        }

        case 'flow_save': {
          requireFirstPartyConversation(ctx, 'background flow_save')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const out = await mobileFlows.save(projectCtx, { name: String(args.name ?? ''), yaml: String(args.yaml ?? ''), description: typeof args.description === 'string' ? args.description : null }, ctx.originConversationId ?? null)
          if (!out.ok) throw new Error(out.error)
          return { ...out, hint: FLOWS_HINT }
        }

        case 'flow_delete': {
          requireFirstPartyConversation(ctx, 'background flow_delete')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const out = mobileFlows.delete(projectCtx, String(args.flowFile ?? ''), ctx.originConversationId ?? null)
          if (!out.ok) throw new Error(out.code === 'flow_not_found' ? 'No such flow: list them with specrails_integrations(mobile_flows).' : out.error)
          return { ok: true }
        }

        case 'flows_run': {
          const chatId = requireFirstPartyConversation(ctx, 'background flows_run')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const out = await mobileFlows.run(projectCtx, { ...(Array.isArray(args.files) ? { files: args.files as string[] } : {}), conversationId: chatId })
          if (!out.ok) throw new Error(out.error)
          return { ...out, hint: 'Running in the mission\'s Processes. When it ends, specrails_integrations(mobile_flows) shows each flow\'s lastResult; tell the user which passed and, for a failure, its reason.' }
        }

        case 'list': {
          const chatId = ctx.firstPartyAgent ? requireFirstPartyConversation(ctx, 'background list') : args.chatId as string | undefined
          if (!chatId?.trim()) throw new Error('list requires a "chatId".')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const terminal = new Set(['exited', 'killed', 'failed', 'interrupted'])
          const processes = listBackgroundProcesses({ projectId: projectCtx.project.id, chatId: chatId.trim(), includeFinished: args.includeFinished !== false })
            .sort((a, b) => Number(terminal.has(a.status)) - Number(terminal.has(b.status)) || b.startedAt - a.startedAt)
          const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(200, Math.max(1, Math.floor(args.limit))) : 50
          const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.max(0, Math.floor(args.offset)) : 0
          return { processes: processes.slice(offset, offset + limit).map(withAppUrls), total: processes.length, offset, limit, hasMore: offset + limit < processes.length,
            ...(Number.isSafeInteger(ctx.desktopPort) && ctx.desktopPort > 0 ? { specrailsApi: { host: '127.0.0.1', port: ctx.desktopPort } } : {}),
            hint: 'History includes persisted executions. interrupted means supervision ended after restart; current OS state is unknown and the historical PID cannot be signalled. Keep application ports separate from the Specrails API. Inspect persisted failure logs before proposing another launch.' }
        }

        case 'kill': {
          const pid = args.pid as number | undefined
          if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('kill requires a positive integer "pid".')
          const chatId = requireFirstPartyConversation(ctx, 'background kill')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const process = stopOwnedBackgroundProcess(pid, { projectId: projectCtx.project.id, chatId: chatId.trim(),
            ...(typeof args.processId === 'string' ? { processId: args.processId } : {}) })
          if (!process) throw new Error('kill requires a registered execution in the same project/chat.')
          if (process.error && !['stopping', 'exited', 'killed', 'failed'].includes(process.status)) throw new Error(process.error)
          return { ok: true, pid, process, status: process.status,
            hint: process.status === 'stopping' ? 'Stop requested; inspect specrails_system(background) op list or logs until terminal before reporting the application stopped.' : 'Inspect the returned terminal status and retained logs.' }
        }

        case 'logs': {
          const pid = args.pid as number | undefined
          if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('logs requires a positive integer "pid".')
          // A first-party turn is confined to its authenticated conversation
          // for reads as well as start/kill. External read-tier clients still
          // supply chatId explicitly because they have no agent capability.
          const chatId = ctx.firstPartyAgent ? requireFirstPartyConversation(ctx, 'background logs') : (args.chatId as string | undefined)
          if (!chatId || !chatId.trim()) throw new Error('logs requires a "chatId".')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(200, Math.max(1, Math.floor(args.limit))) : 100
          const logs = getBackgroundProcessLogs(pid, {
            projectId: projectCtx.project.id,
            chatId: chatId.trim(),
            ...(typeof args.processId === 'string' ? { processId: args.processId } : {}),
            limit,
          })
          if (!logs) throw new Error('logs requires a registered pid in the same project/chat; logs may have expired.')
          const { appUrls } = withAppUrls(logs.process)
          return {
            ok: true,
            ...logs,
            ...(appUrls ? { appUrls, appUrlsHint: APP_URLS_HINT } : {}),
            hint: logs.lines.length > 0
              ? 'Inspect stdout/stderr to explain why the background process exited or failed.'
              : 'No stdout/stderr output has been captured yet. Check the returned process status; empty logs do not prove application readiness.',
          }
        }

        default:
          throw new Error(`Unknown action "${action}".`)
      }
    },
  }
}
